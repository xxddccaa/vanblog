#!/usr/bin/env bash
set -euo pipefail

log() {
  echo "[all-in-one] $*"
}

POSTGRES_PORT="${POSTGRES_PORT:-5432}"
POSTGRES_DB="${POSTGRES_DB:-vanblog}"
POSTGRES_USER="${POSTGRES_USER:-postgres}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-}"
POSTGRES_DATA_DIR="${PGDATA:-/var/lib/postgresql/data}"
POSTGRES_SOCKET_DIR="/var/run/postgresql"
POSTGRES_SHARED_BUFFERS="${POSTGRES_SHARED_BUFFERS:-}"
POSTGRES_WORK_MEM="${POSTGRES_WORK_MEM:-}"
POSTGRES_MAINTENANCE_WORK_MEM="${POSTGRES_MAINTENANCE_WORK_MEM:-}"
POSTGRES_EFFECTIVE_CACHE_SIZE="${POSTGRES_EFFECTIVE_CACHE_SIZE:-}"
POSTGRES_MAX_CONNECTIONS="${POSTGRES_MAX_CONNECTIONS:-}"
POSTGRES_CHECKPOINT_TIMEOUT="${POSTGRES_CHECKPOINT_TIMEOUT:-}"
POSTGRES_MAX_WAL_SIZE="${POSTGRES_MAX_WAL_SIZE:-}"
REDIS_PORT="${REDIS_PORT:-6379}"
REDIS_DATA_DIR="${VANBLOG_REDIS_DIR:-/data/redis}"
REDIS_CONFIG_FILE="${REDIS_CONFIG_FILE:-/tmp/vanblog-redis.conf}"
REDIS_SAVE_POLICY="${REDIS_SAVE_POLICY:-60 1}"
REDIS_APPENDONLY="$(printf '%s' "${REDIS_APPENDONLY:-yes}" | tr '[:upper:]' '[:lower:]')"
REDIS_MAXMEMORY="${REDIS_MAXMEMORY:-}"
REDIS_MAXMEMORY_POLICY="${REDIS_MAXMEMORY_POLICY:-}"
REDIS_LOGLEVEL="${REDIS_LOGLEVEL:-warning}"
REDIS_PASSWORD="${REDIS_PASSWORD:-}"
WEBSITE_CONTROL_PORT="${WEBSITE_CONTROL_PORT:-3011}"

server_pid=""
website_pid=""
admin_pid=""
redis_pid=""
postgres_pid=""
caddy_pid=""

wait_for_command() {
  local description="$1"
  shift
  local attempts="${WAIT_FOR_ATTEMPTS:-60}"
  local sleep_seconds="${WAIT_FOR_SLEEP_SECONDS:-2}"

  for ((i = 1; i <= attempts; i += 1)); do
    if "$@" >/dev/null 2>&1; then
      return 0
    fi
    sleep "${sleep_seconds}"
  done

  log "timed out waiting for ${description}"
  return 1
}

wait_for_http() {
  local description="$1"
  local url="$2"
  wait_for_command "${description}" wget -q -O /dev/null "${url}"
}

ensure_directories() {
  mkdir -p \
    "${POSTGRES_DATA_DIR}" \
    "${POSTGRES_SOCKET_DIR}" \
    "${REDIS_DATA_DIR}" \
    /app/static \
    /var/log \
    /var/log/nginx \
    /var/lib/nginx/logs \
    /home/vanblog/.config/aliyunpan \
    /root/.config/caddy \
    /root/.local/share/caddy \
    /var/log/vanblog-secrets
  chown -R postgres:postgres /var/lib/postgresql "${POSTGRES_SOCKET_DIR}" "${POSTGRES_DATA_DIR}"
  chown -R vanblog:vanblog /app/static /var/log /home/vanblog
  chmod 700 /var/log/vanblog-secrets
}

ensure_runtime_secret() {
  local supplied="$1"
  local secret_file="$2"
  local weak_value="${3:-}"

  if [[ -n "${supplied}" && "${supplied}" != "${weak_value}" && "${#supplied}" -ge 16 ]]; then
    printf '%s' "${supplied}"
    return
  fi
  if [[ -f "${secret_file}" ]]; then
    tr -d '\r\n' < "${secret_file}"
    return
  fi

  local generated
  generated="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
  (umask 077 && printf '%s\n' "${generated}" > "${secret_file}")
  printf '%s' "${generated}"
}

initialize_runtime_secrets() {
  POSTGRES_PASSWORD="$(
    ensure_runtime_secret "${POSTGRES_PASSWORD}" \
      /var/log/vanblog-secrets/postgres.password postgres
  )"
  REDIS_PASSWORD="$(
    ensure_runtime_secret "${REDIS_PASSWORD}" \
      /var/log/vanblog-secrets/redis.password ""
  )"
  export POSTGRES_PASSWORD REDIS_PASSWORD
}

read_cgroup_memory_mb() {
  local raw=""
  local candidate
  local file
  for file in /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory/memory.limit_in_bytes; do
    if [[ -r "${file}" ]]; then
      candidate="$(tr -d '[:space:]' < "${file}")"
      # Only stop once a numeric limit within signed 64-bit bounds is found so
      # hybrid cgroup v1+v2 hosts with memory.max="max" fall through to v1.
      if [[ "${candidate}" =~ ^[0-9]+$ ]] && (( ${#candidate} <= 18 )); then
        raw="${candidate}"
        break
      fi
    fi
  done

  if [[ -z "${raw}" ]]; then
    printf '0'
    return
  fi

  local mb=$(( 10#${raw} / 1048576 ))
  if (( mb > 0 )); then
    printf '%s' "${mb}"
  else
    printf '0'
  fi
}

read_host_memory_mb() {
  if [[ ! -r /proc/meminfo ]]; then
    printf '0'
    return
  fi
  local kb
  kb="$(awk '/^MemTotal:/ { print $2; exit }' /proc/meminfo 2>/dev/null || true)"
  if [[ "${kb}" =~ ^[0-9]+$ ]] && (( ${#kb} <= 18 )) && (( 10#${kb} > 0 )); then
    printf '%s' "$(( 10#${kb} / 1024 ))"
  else
    printf '0'
  fi
}

detect_memory_limit_mb() {
  local env_mb="${VANBLOG_MEMORY_TOTAL_MB:-}"
  if [[ "${env_mb}" =~ ^[0-9]+$ ]] && (( ${#env_mb} <= 18 )) && (( 10#${env_mb} > 0 )); then
    printf '%s' "$(( 10#${env_mb} ))"
    return
  fi

  local cgroup_mb host_mb
  cgroup_mb="$(read_cgroup_memory_mb)"
  host_mb="$(read_host_memory_mb)"

  if (( cgroup_mb > 0 && host_mb > 0 )); then
    if (( cgroup_mb < host_mb )); then
      printf '%s' "${cgroup_mb}"
    else
      printf '%s' "${host_mb}"
    fi
  elif (( cgroup_mb > 0 )); then
    printf '%s' "${cgroup_mb}"
  elif (( host_mb > 0 )); then
    printf '%s' "${host_mb}"
  else
    printf '0'
  fi
}

apply_memory_defaults() {
  local mem_mb
  mem_mb="$(detect_memory_limit_mb)"

  local default_shared_buffers default_work_mem default_maint_work_mem
  local default_effective_cache default_max_conn default_max_wal default_redis_maxmem

  # Tier defaults to keep single-container PostgreSQL + Redis safe on 1-8GB VPS
  # hosts; unknown memory falls back to the smallest 1GB tier.
  if (( mem_mb == 0 || mem_mb <= 1536 )); then
    default_shared_buffers="128MB"
    default_work_mem="4MB"
    default_maint_work_mem="32MB"
    default_effective_cache="256MB"
    default_max_conn="40"
    default_max_wal="512MB"
    default_redis_maxmem="64mb"
  elif (( mem_mb <= 3072 )); then
    default_shared_buffers="256MB"
    default_work_mem="8MB"
    default_maint_work_mem="64MB"
    default_effective_cache="768MB"
    default_max_conn="60"
    default_max_wal="1GB"
    default_redis_maxmem="128mb"
  elif (( mem_mb <= 6144 )); then
    default_shared_buffers="512MB"
    default_work_mem="16MB"
    default_maint_work_mem="128MB"
    default_effective_cache="1536MB"
    default_max_conn="100"
    default_max_wal="2GB"
    default_redis_maxmem="256mb"
  elif (( mem_mb <= 12288 )); then
    default_shared_buffers="1GB"
    default_work_mem="16MB"
    default_maint_work_mem="256MB"
    default_effective_cache="3GB"
    default_max_conn="120"
    default_max_wal="2GB"
    default_redis_maxmem="512mb"
  else
    default_shared_buffers="2GB"
    default_work_mem="32MB"
    default_maint_work_mem="512MB"
    default_effective_cache="6GB"
    default_max_conn="200"
    default_max_wal="4GB"
    default_redis_maxmem="1gb"
  fi

  POSTGRES_SHARED_BUFFERS="${POSTGRES_SHARED_BUFFERS:-${default_shared_buffers}}"
  POSTGRES_WORK_MEM="${POSTGRES_WORK_MEM:-${default_work_mem}}"
  POSTGRES_MAINTENANCE_WORK_MEM="${POSTGRES_MAINTENANCE_WORK_MEM:-${default_maint_work_mem}}"
  POSTGRES_EFFECTIVE_CACHE_SIZE="${POSTGRES_EFFECTIVE_CACHE_SIZE:-${default_effective_cache}}"
  POSTGRES_MAX_CONNECTIONS="${POSTGRES_MAX_CONNECTIONS:-${default_max_conn}}"
  POSTGRES_CHECKPOINT_TIMEOUT="${POSTGRES_CHECKPOINT_TIMEOUT:-15min}"
  POSTGRES_MAX_WAL_SIZE="${POSTGRES_MAX_WAL_SIZE:-${default_max_wal}}"
  REDIS_MAXMEMORY="${REDIS_MAXMEMORY:-${default_redis_maxmem}}"
  REDIS_MAXMEMORY_POLICY="${REDIS_MAXMEMORY_POLICY:-allkeys-lru}"

  log "memory tuning (detected=${mem_mb}MB): pg_shared_buffers=${POSTGRES_SHARED_BUFFERS} pg_effective_cache=${POSTGRES_EFFECTIVE_CACHE_SIZE} pg_max_conn=${POSTGRES_MAX_CONNECTIONS} redis_maxmemory=${REDIS_MAXMEMORY}"
}

write_postgres_runtime_config() {
  local main_config="${POSTGRES_DATA_DIR}/postgresql.conf"
  local tuning_config="${POSTGRES_DATA_DIR}/vanblog-tuning.conf"

  if ! grep -Fq "include_if_exists = 'vanblog-tuning.conf'" "${main_config}"; then
    echo "include_if_exists = 'vanblog-tuning.conf'" >> "${main_config}"
  fi

  cat > "${tuning_config}" <<CFG
listen_addresses = '127.0.0.1'
port = ${POSTGRES_PORT}
unix_socket_directories = '${POSTGRES_SOCKET_DIR}'
CFG

  if [[ -n "${POSTGRES_SHARED_BUFFERS}" ]]; then
    echo "shared_buffers = '${POSTGRES_SHARED_BUFFERS}'" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_WORK_MEM}" ]]; then
    echo "work_mem = '${POSTGRES_WORK_MEM}'" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_MAINTENANCE_WORK_MEM}" ]]; then
    echo "maintenance_work_mem = '${POSTGRES_MAINTENANCE_WORK_MEM}'" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_EFFECTIVE_CACHE_SIZE}" ]]; then
    echo "effective_cache_size = '${POSTGRES_EFFECTIVE_CACHE_SIZE}'" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_MAX_CONNECTIONS}" ]]; then
    echo "max_connections = ${POSTGRES_MAX_CONNECTIONS}" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_CHECKPOINT_TIMEOUT}" ]]; then
    echo "checkpoint_timeout = '${POSTGRES_CHECKPOINT_TIMEOUT}'" >> "${tuning_config}"
  fi
  if [[ -n "${POSTGRES_MAX_WAL_SIZE}" ]]; then
    echo "max_wal_size = '${POSTGRES_MAX_WAL_SIZE}'" >> "${tuning_config}"
  fi

  chown postgres:postgres "${tuning_config}"
}

write_redis_runtime_config() {
  case "${REDIS_APPENDONLY}" in
    yes|no)
      ;;
    *)
      log "invalid REDIS_APPENDONLY value: ${REDIS_APPENDONLY}; expected yes or no"
      exit 1
      ;;
  esac

  cat > "${REDIS_CONFIG_FILE}" <<CFG
bind 127.0.0.1
port ${REDIS_PORT}
dir ${REDIS_DATA_DIR}
appendonly ${REDIS_APPENDONLY}
loglevel ${REDIS_LOGLEVEL}
requirepass ${REDIS_PASSWORD}
CFG

  if [[ -z "${REDIS_SAVE_POLICY}" ]]; then
    echo 'save ""' >> "${REDIS_CONFIG_FILE}"
  else
    read -r -a save_tokens <<< "${REDIS_SAVE_POLICY}"
    if (( ${#save_tokens[@]} == 0 || ${#save_tokens[@]} % 2 != 0 )); then
      log "invalid REDIS_SAVE_POLICY value: ${REDIS_SAVE_POLICY}"
      exit 1
    fi
    local i
    for ((i = 0; i < ${#save_tokens[@]}; i += 2)); do
      echo "save ${save_tokens[i]} ${save_tokens[i + 1]}" >> "${REDIS_CONFIG_FILE}"
    done
  fi

  if [[ -n "${REDIS_MAXMEMORY}" ]]; then
    echo "maxmemory ${REDIS_MAXMEMORY}" >> "${REDIS_CONFIG_FILE}"
  fi
  if [[ -n "${REDIS_MAXMEMORY_POLICY}" ]]; then
    echo "maxmemory-policy ${REDIS_MAXMEMORY_POLICY}" >> "${REDIS_CONFIG_FILE}"
  fi
}

init_postgres() {
  if [[ -f "${POSTGRES_DATA_DIR}/PG_VERSION" ]]; then
    local existing_version
    existing_version="$(cat "${POSTGRES_DATA_DIR}/PG_VERSION")"
    if [[ "${existing_version}" != 16* ]]; then
      log "unsupported PostgreSQL data directory version: ${existing_version}; expected 16.x"
      exit 1
    fi
    return 0
  fi

  log "initializing PostgreSQL data directory"
  local password_file
  password_file="$(mktemp)"
  printf '%s\n' "${POSTGRES_PASSWORD}" > "${password_file}"
  chmod 600 "${password_file}"
  chown postgres:postgres "${password_file}"

  su-exec postgres initdb \
    -D "${POSTGRES_DATA_DIR}" \
    --username="${POSTGRES_USER}" \
    --pwfile="${password_file}" \
    --auth-host=scram-sha-256 \
    --auth-local=trust

  rm -f "${password_file}"

  cat >> "${POSTGRES_DATA_DIR}/pg_hba.conf" <<CFG
host all all 127.0.0.1/32 scram-sha-256
host all all ::1/128 scram-sha-256
CFG
}

start_postgres() {
  log "starting PostgreSQL"
  su-exec postgres postgres -D "${POSTGRES_DATA_DIR}" &
  postgres_pid=$!
  wait_for_command "PostgreSQL" pg_isready -h 127.0.0.1 -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" -d postgres
}

ensure_postgres_password() {
  su-exec postgres psql \
    -U "${POSTGRES_USER}" \
    -d postgres \
    -v ON_ERROR_STOP=1 \
    -v role_name="${POSTGRES_USER}" \
    -v role_password="${POSTGRES_PASSWORD}" <<'SQL'
SELECT format('ALTER ROLE %I WITH PASSWORD %L', :'role_name', :'role_password')
\gexec
SQL
}

ensure_postgres_database() {
  local db_name="$1"
  su-exec postgres psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 <<SQL
SELECT format('CREATE DATABASE %I', '${db_name}')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${db_name}');
\gexec
SQL
}

start_redis() {
  log "starting Redis"
  write_redis_runtime_config
  redis-server "${REDIS_CONFIG_FILE}" &
  redis_pid=$!
  wait_for_command "Redis" env REDISCLI_AUTH="${REDIS_PASSWORD}" redis-cli -h 127.0.0.1 -p "${REDIS_PORT}" ping
}

start_apps() {
  local postgres_password_url
  local redis_password_url
  postgres_password_url="$(
    node -e "process.stdout.write(encodeURIComponent(process.argv[1]))" "${POSTGRES_PASSWORD}"
  )"
  redis_password_url="$(
    node -e "process.stdout.write(encodeURIComponent(process.argv[1]))" "${REDIS_PASSWORD}"
  )"
  export NODE_ENV="${NODE_ENV:-production}"
  export VAN_BLOG_DATABASE_URL="${VAN_BLOG_DATABASE_URL:-postgresql://${POSTGRES_USER}:${postgres_password_url}@127.0.0.1:${POSTGRES_PORT}/${POSTGRES_DB}}"
  export VAN_BLOG_REDIS_URL="${VAN_BLOG_REDIS_URL:-redis://:${redis_password_url}@127.0.0.1:${REDIS_PORT}}"
  export VANBLOG_CADDY_API_URL="${VANBLOG_CADDY_API_URL:-http://127.0.0.1:2019}"
  export VANBLOG_WEBSITE_CONTROL_URL="${VANBLOG_WEBSITE_CONTROL_URL:-http://127.0.0.1:${WEBSITE_CONTROL_PORT}}"
  export VANBLOG_WEBSITE_ISR_BASE="${VANBLOG_WEBSITE_ISR_BASE:-http://127.0.0.1:3001/api/revalidate?path=}"
  export VAN_BLOG_CADDY_MANAGE_HTTPS="${VAN_BLOG_CADDY_MANAGE_HTTPS:-false}"

  log "starting server"
  (
    cd /app/server
    exec bash entrypoint.sh
  ) &
  server_pid=$!

  log "starting website"
  (
    cd /app/website
    exec sh entrypoint.sh
  ) &
  website_pid=$!

  log "starting admin"
  nginx -g 'daemon off;' &
  admin_pid=$!

  wait_for_http "server" "http://127.0.0.1:3000/api/health"
  wait_for_http "website" "http://127.0.0.1:${WEBSITE_CONTROL_PORT}/health"
  wait_for_http "admin" "http://127.0.0.1:3002/admin/"
}

start_caddy() {
  log "starting Caddy"
  caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
  caddy_pid=$!
  wait_for_http "public HTTP entrypoint" "http://127.0.0.1/"
}

cleanup() {
  set +e

  for pid in "${caddy_pid}" "${admin_pid}" "${website_pid}" "${server_pid}" "${redis_pid}"; do
    if [[ -n "${pid}" ]]; then
      kill "${pid}" 2>/dev/null || true
    fi
  done

  if [[ -n "${postgres_pid}" ]]; then
    kill "${postgres_pid}" 2>/dev/null || true
  fi

  wait || true
}

# Allow tests to source helper functions without starting services or traps.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  return 0
fi

trap cleanup EXIT INT TERM

ensure_directories
initialize_runtime_secrets
apply_memory_defaults
init_postgres
write_postgres_runtime_config
start_postgres
ensure_postgres_password
ensure_postgres_database "${POSTGRES_DB}"
start_redis
start_apps
start_caddy

log "all services are up"
wait -n \
  "${postgres_pid}" \
  "${redis_pid}" \
  "${server_pid}" \
  "${website_pid}" \
  "${admin_pid}" \
  "${caddy_pid}"
log "a managed process exited; stopping container"
exit 1
