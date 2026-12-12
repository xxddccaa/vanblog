#!/usr/bin/env bash
# Shared helpers for native-dev-{up,down,status}.sh. Source after native-dev-env.sh.

native_dev_log() { printf '[native-dev] %s\n' "$*"; }
native_dev_warn() { printf '[native-dev] WARN: %s\n' "$*" >&2; }
native_dev_die() {
  printf '[native-dev] ERROR: %s\n' "$*" >&2
  exit 1
}

native_dev_curl() { curl --noproxy '*' -fsS --max-time 20 "$@"; }

# ---------------------------------------------------------------------------
# Ports

native_dev_port_listeners() {
  if command -v ss > /dev/null 2>&1; then
    ss -ltnpH "sport = :$1" 2>/dev/null
  elif command -v lsof > /dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | tail -n +2
  fi
}

native_dev_port_in_use() { [[ -n "$(native_dev_port_listeners "$1")" ]]; }

native_dev_port_open() {
  (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null
}

# ---------------------------------------------------------------------------
# Process identity & tracking

native_dev_proc_start_token() {
  local pid="$1"
  if [[ -r "/proc/${pid}/stat" ]]; then
    local stat
    stat="$(cat "/proc/${pid}/stat" 2>/dev/null)" || return 1
    stat="${stat##*) }"
    # shellcheck disable=SC2086
    set -- ${stat}
    [[ "$1" != "Z" ]] || return 1
    printf '%s' "${20}"
    return 0
  fi
  ps -o lstart= -p "${pid}" 2>/dev/null | tr -s ' ' '_'
}

native_dev_proc_alive() {
  local pid="$1" token="$2"
  [[ -n "${pid}" && -n "${token}" ]] || return 1
  kill -0 "${pid}" 2>/dev/null || return 1
  [[ "$(native_dev_proc_start_token "${pid}" 2>/dev/null || true)" == "${token}" ]]
}

native_dev_group_members() {
  ps -e -o pid= -o pgid= 2>/dev/null | awk -v g="$1" '$2 == g { print $1 }'
}

native_dev_group_is_ours() {
  local pgid="$1" token="$2" leader_token
  if kill -0 "${pgid}" 2>/dev/null; then
    leader_token="$(native_dev_proc_start_token "${pgid}" 2>/dev/null || true)"
    [[ "${leader_token}" == "${token}" ]] || return 1
  fi
  [[ -n "$(native_dev_group_members "${pgid}" | head -n 1)" ]]
}

native_dev_pidfile() { printf '%s/%s.pid' "${NATIVE_DEV_PID_DIR}" "$1"; }

native_dev_svc_pid() {
  local file pid token
  file="$(native_dev_pidfile "$1")"
  [[ -s "${file}" ]] || return 1
  read -r pid token < "${file}" || true
  [[ -n "${pid:-}" && -n "${token:-}" ]] || return 1
  native_dev_proc_alive "${pid}" "${token}" || return 1
  printf '%s' "${pid}"
}

native_dev_start_service() {
  local name="$1" cwd="$2" logfile="$3"
  shift 3
  local pidfile tmp pid token i
  pidfile="$(native_dev_pidfile "${name}")"
  tmp="${pidfile}.starting"
  rm -f "${tmp}" "${pidfile}"

  (
    cd "${cwd}"
    if command -v setsid > /dev/null 2>&1 && setsid --help 2>&1 | grep -q -- '-f'; then
      setsid -f bash -c 'echo $$ > "$0"; exec "$@"' "${tmp}" "$@" \
        >> "${logfile}" 2>&1 < /dev/null
    else
      nohup bash -c 'echo $$ > "$0"; exec "$@"' "${tmp}" "$@" \
        >> "${logfile}" 2>&1 < /dev/null &
    fi
  )

  for ((i = 0; i < 100; i++)); do
    [[ -s "${tmp}" ]] && break
    sleep 0.1
  done
  [[ -s "${tmp}" ]] || native_dev_die "${name} did not report a pid; see ${logfile}"
  pid="$(cat "${tmp}")"
  token="$(native_dev_proc_start_token "${pid}")" || native_dev_die "${name} exited immediately; see ${logfile}"
  printf '%s %s\n' "${pid}" "${token}" > "${pidfile}"
  rm -f "${tmp}"
  native_dev_log "${name} started (pid ${pid}, log ${logfile})"
}

native_dev_stop_service() {
  local name="$1" grace="${2:-20}"
  local pidfile pid token i
  pidfile="$(native_dev_pidfile "${name}")"
  if [[ ! -s "${pidfile}" ]]; then
    native_dev_log "${name} is not running"
    return 0
  fi
  read -r pid token < "${pidfile}" || true
  if [[ -z "${pid:-}" || -z "${token:-}" ]]; then
    rm -f "${pidfile}"
    native_dev_log "${name} is not running"
    return 0
  fi

  if ! native_dev_proc_alive "${pid}" "${token}"; then
    if ! native_dev_group_is_ours "${pid}" "${token}"; then
      rm -f "${pidfile}"
      native_dev_log "${name} is not running"
      return 0
    fi
    native_dev_log "${name} leader exited; stopping child processes in group ${pid}"
  fi

  kill -TERM -- "-${pid}" 2>/dev/null || kill -TERM "${pid}" 2>/dev/null || true
  for ((i = 0; i < grace * 5; i++)); do
    native_dev_group_is_ours "${pid}" "${token}" || break
    sleep 0.2
  done
  if native_dev_group_is_ours "${pid}" "${token}"; then
    native_dev_warn "${name} did not exit within ${grace}s; sending SIGKILL"
    kill -KILL -- "-${pid}" 2>/dev/null || kill -KILL "${pid}" 2>/dev/null || true
    sleep 0.5
  fi
  if native_dev_group_is_ours "${pid}" "${token}"; then
    native_dev_warn "${name} still has live processes in group ${pid}"
    return 1
  fi
  rm -f "${pidfile}"
  native_dev_log "${name} stopped"
}

# ---------------------------------------------------------------------------
# Readiness probes

native_dev_log_tail() {
  local file="${NATIVE_DEV_LOG_DIR}/$1.log"
  [[ -f "${file}" ]] || return 0
  printf '[native-dev] last lines of %s:\n' "${file}" >&2
  tail -n 20 "${file}" >&2 || true
}

native_dev_wait_http() {
  local name="$1" url="$2" timeout="$3" svc="${4:-}"
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    if native_dev_curl -o /dev/null "${url}" 2>/dev/null; then
      native_dev_log "${name} is ready: ${url}"
      return 0
    fi
    if [[ -n "${svc}" ]] && ! native_dev_svc_pid "${svc}" > /dev/null; then
      native_dev_log_tail "${svc}"
      native_dev_die "${name} exited before becoming ready; see ${NATIVE_DEV_LOG_DIR}/${svc}.log"
    fi
    sleep 2
  done
  [[ -z "${svc}" ]] || native_dev_log_tail "${svc}"
  native_dev_die "${name} did not become ready within ${timeout}s: ${url}"
}

native_dev_wait_tcp() {
  local name="$1" port="$2" timeout="$3" svc="${4:-}"
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    if native_dev_port_open "${port}"; then
      native_dev_log "${name} is ready: 127.0.0.1:${port}"
      return 0
    fi
    if [[ -n "${svc}" ]] && ! native_dev_svc_pid "${svc}" > /dev/null; then
      native_dev_log_tail "${svc}"
      native_dev_die "${name} exited before becoming ready; see ${NATIVE_DEV_LOG_DIR}/${svc}.log"
    fi
    sleep 2
  done
  [[ -z "${svc}" ]] || native_dev_log_tail "${svc}"
  native_dev_die "${name} did not listen on 127.0.0.1:${port} within ${timeout}s"
}

# ---------------------------------------------------------------------------
# PostgreSQL (runs as `postgres` when invoked as root, or directly as current user)

native_dev_pg_uses_service_user() {
  [[ "$(id -u)" -eq 0 ]] && id postgres > /dev/null 2>&1
}

native_dev_as_postgres() {
  if native_dev_pg_uses_service_user; then
    runuser -u postgres -- "$@"
  else
    "$@"
  fi
}

native_dev_pg_mkdir_owned() {
  local mode="$1" dir="$2"
  if native_dev_pg_uses_service_user; then
    install -d -o postgres -g postgres -m "${mode}" "${dir}"
  else
    mkdir -p "${dir}"
    chmod "${mode}" "${dir}"
  fi
}

native_dev_pg_touch_owned() {
  local mode="$1" file="$2"
  if [[ ! -e "${file}" ]]; then
    if native_dev_pg_uses_service_user; then
      install -m "${mode}" -o postgres -g postgres /dev/null "${file}"
    else
      : > "${file}"
      chmod "${mode}" "${file}"
    fi
  elif native_dev_pg_uses_service_user; then
    chown postgres:postgres "${file}"
    chmod "${mode}" "${file}"
  else
    chmod "${mode}" "${file}"
  fi
}

native_dev_psql() {
  PGPASSWORD="${NATIVE_DEV_PG_PASSWORD}" "${NATIVE_DEV_PG_BIN}/psql" \
    -h 127.0.0.1 -p "${POSTGRES_PORT}" -U "${NATIVE_DEV_PG_USER}" -v ON_ERROR_STOP=1 -qAt "$@"
}

native_dev_pg_identity() {
  local pidfile="${NATIVE_DEV_PG_DATA}/postmaster.pid" pid recorded_dir cmdline
  [[ -s "${pidfile}" ]] || {
    echo stopped
    return 0
  }
  pid="$(head -n 1 "${pidfile}" 2> /dev/null || true)"
  recorded_dir="$(sed -n 2p "${pidfile}" 2> /dev/null || true)"
  [[ -n "${pid}" ]] || {
    echo stopped
    return 0
  }
  if ! kill -0 "${pid}" 2> /dev/null; then
    echo stopped
    return 0
  fi
  if [[ -r "/proc/${pid}/cmdline" ]]; then
    cmdline="$(tr '\0' ' ' < "/proc/${pid}/cmdline" 2> /dev/null || true)"
  else
    cmdline="$(ps -o command= -p "${pid}" 2>/dev/null || true)"
  fi
  if [[ "${recorded_dir}" != "${NATIVE_DEV_PG_DATA}" ]] \
    || [[ "${cmdline}" != *postgres* ]] \
    || [[ "${cmdline}" != *"-D ${NATIVE_DEV_PG_DATA}"* ]]; then
    echo foreign
    return 0
  fi
  echo ours
}

native_dev_pg_running() { [[ "$(native_dev_pg_identity)" == "ours" ]]; }

native_dev_pg_init() {
  [[ -f "${NATIVE_DEV_PG_DATA}/PG_VERSION" ]] && return 0
  if [[ "$(id -u)" -eq 0 ]] && ! native_dev_pg_uses_service_user; then
    native_dev_die "PostgreSQL cannot initialize as root without a local 'postgres' system user; re-run as a non-root user or create the 'postgres' user"
  fi
  local pwfile="${NATIVE_DEV_PG_RUN_DIR}/initdb.pw"
  local -a locale_args=()
  if command -v locale > /dev/null 2>&1; then
    local avail_locales
    avail_locales="$(locale -a 2> /dev/null || true)"
    if grep -Fxq 'C.UTF-8' <<< "${avail_locales}" || grep -Fxq 'C.utf8' <<< "${avail_locales}"; then
      locale_args=(--locale=C.UTF-8)
    elif grep -Fxq 'en_US.UTF-8' <<< "${avail_locales}" || grep -Fxq 'en_US.utf8' <<< "${avail_locales}"; then
      locale_args=(--locale=en_US.UTF-8)
    fi
  fi
  native_dev_log "initializing PostgreSQL data directory ${NATIVE_DEV_PG_DATA}"
  native_dev_pg_mkdir_owned 0700 "${NATIVE_DEV_PG_DATA}"
  native_dev_pg_mkdir_owned 0750 "${NATIVE_DEV_PG_RUN_DIR}"
  native_dev_pg_touch_owned 0600 "${pwfile}"
  printf '%s' "${NATIVE_DEV_PG_PASSWORD}" > "${pwfile}"
  native_dev_as_postgres "${NATIVE_DEV_PG_BIN}/initdb" -D "${NATIVE_DEV_PG_DATA}" -U "${NATIVE_DEV_PG_USER}" \
    --pwfile="${pwfile}" --auth-local=trust --auth-host=scram-sha-256 \
    -E UTF8 ${locale_args[@]+"${locale_args[@]}"} > "${NATIVE_DEV_LOG_DIR}/postgres-initdb.log" 2>&1 \
    || {
      rm -f "${pwfile}"
      native_dev_die "initdb failed; see ${NATIVE_DEV_LOG_DIR}/postgres-initdb.log"
    }
  rm -f "${pwfile}"
}

native_dev_pg_start() {
  local identity
  identity="$(native_dev_pg_identity)"
  if [[ "${identity}" == "ours" ]]; then
    native_dev_log "postgres is already running (data dir ${NATIVE_DEV_PG_DATA})"
    return 0
  fi
  if [[ "${identity}" == "foreign" ]]; then
    native_dev_die "${NATIVE_DEV_PG_DATA}/postmaster.pid points at a live unrelated process; refusing to touch it"
  fi
  native_dev_pg_init
  native_dev_pg_mkdir_owned 0750 "${NATIVE_DEV_PG_RUN_DIR}"
  native_dev_pg_touch_owned 0640 "${NATIVE_DEV_LOG_DIR}/postgres.log"
  native_dev_log "starting postgres on 127.0.0.1:${POSTGRES_PORT}"
  native_dev_as_postgres "${NATIVE_DEV_PG_BIN}/pg_ctl" start -D "${NATIVE_DEV_PG_DATA}" -w -t 60 \
    -l "${NATIVE_DEV_LOG_DIR}/postgres.log" \
    -o "-p ${POSTGRES_PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${NATIVE_DEV_PG_RUN_DIR}" \
    > /dev/null || native_dev_die "postgres failed to start; see ${NATIVE_DEV_LOG_DIR}/postgres.log"
  [[ "$(native_dev_pg_identity)" == "ours" ]] || native_dev_die "postgres started but its identity could not be verified"
}

native_dev_pg_stop() {
  local identity pid i
  identity="$(native_dev_pg_identity)"
  if [[ "${identity}" == "stopped" ]]; then
    native_dev_log "postgres is not running"
    return 0
  fi
  if [[ "${identity}" == "foreign" ]]; then
    native_dev_warn "${NATIVE_DEV_PG_DATA}/postmaster.pid points at a live unrelated process; leaving it untouched"
    return 1
  fi

  pid="$(head -n 1 "${NATIVE_DEV_PG_DATA}/postmaster.pid")"
  native_dev_log "stopping postgres (pid ${pid})"
  kill -INT "${pid}" 2> /dev/null || true
  for ((i = 0; i < 300; i++)); do
    [[ "$(native_dev_pg_identity)" == "stopped" ]] && break
    sleep 0.2
  done
  if [[ "$(native_dev_pg_identity)" != "stopped" ]]; then
    native_dev_warn "postgres did not stop within 60s; sending SIGQUIT"
    kill -QUIT "${pid}" 2> /dev/null || true
    sleep 2
  fi
  [[ "$(native_dev_pg_identity)" == "stopped" ]] || native_dev_die "postgres is still running; see ${NATIVE_DEV_LOG_DIR}/postgres.log"
  native_dev_log "postgres stopped"
}

native_dev_pg_ensure_database() {
  local exists
  exists="$(native_dev_psql -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '${NATIVE_DEV_PG_DATABASE}'")"
  if [[ "${exists}" == "1" ]]; then
    native_dev_log "database ${NATIVE_DEV_PG_DATABASE} already exists"
    return 0
  fi
  native_dev_psql -d postgres -c "CREATE DATABASE \"${NATIVE_DEV_PG_DATABASE}\"" > /dev/null
  native_dev_log "created database ${NATIVE_DEV_PG_DATABASE}"
}

# ---------------------------------------------------------------------------
# Stack lock (O_EXCL + atomic rename for stale locks; avoids inherited fds)

NATIVE_DEV_LOCK_FILE="${NATIVE_DEV_PID_DIR}/stack.lock"

native_dev_lock_write() { (set -o noclobber; printf '%s\n' "$$" > "${NATIVE_DEV_LOCK_FILE}") 2> /dev/null; }

native_dev_lock() {
  local holder i
  for ((i = 0; i < 100; i++)); do
    if native_dev_lock_write; then
      return 0
    fi
    holder="$(cat "${NATIVE_DEV_LOCK_FILE}" 2> /dev/null || true)"
    if [[ -z "${holder}" ]]; then
      sleep 0.1
      continue
    fi
    if kill -0 "${holder}" 2> /dev/null; then
      native_dev_die "another native-dev operation is already running (pid ${holder})"
    fi
    mv "${NATIVE_DEV_LOCK_FILE}" "${NATIVE_DEV_LOCK_FILE}.stale.$$" 2> /dev/null && {
      native_dev_warn "removed stale lock left by pid ${holder}"
      rm -f "${NATIVE_DEV_LOCK_FILE}.stale.$$"
    }
    sleep 0.1
  done
  native_dev_die "cannot acquire ${NATIVE_DEV_LOCK_FILE}"
}

native_dev_unlock() {
  if [[ "$(cat "${NATIVE_DEV_LOCK_FILE}" 2> /dev/null || true)" == "$$" ]]; then
    rm -f "${NATIVE_DEV_LOCK_FILE}"
  fi
}

native_dev_stop_all() {
  local svc failed=0 port
  for svc in proxy admin server website guard redis; do
    native_dev_stop_service "${svc}" || failed=1
  done
  native_dev_pg_stop || failed=1

  for port in "${NATIVE_DEV_HTTP_PORT}" "${ADMIN_PORT}" "${SERVER_PORT}" "${WEBSITE_PORT}" \
    "${WEBSITE_CONTROL_PORT}" "${REDIS_PORT}" "${POSTGRES_PORT}"; do
    if native_dev_port_in_use "${port}"; then
      native_dev_warn "port ${port} is held by a process this stack does not manage (left untouched):"
      native_dev_port_listeners "${port}" >&2
    fi
  done
  return "${failed}"
}
