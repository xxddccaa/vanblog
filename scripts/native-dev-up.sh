#!/usr/bin/env bash
# Starts the native (no-Docker) VanBlog dev stack:
# PostgreSQL, Redis, website, server, admin, and Caddy reverse proxy.
# Usage: native-dev-up.sh [--restart]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native-dev-env.sh
source "${SCRIPT_DIR}/native-dev-env.sh"
# shellcheck source=native-dev-lib.sh
source "${SCRIPT_DIR}/native-dev-lib.sh"

START_TIMEOUT="${VANBLOG_NATIVE_START_TIMEOUT:-420}"

case "${1:-}" in
  "") RESTART=0 ;;
  --restart) RESTART=1 ;;
  -h | --help)
    printf 'Usage: %s [--restart]\n' "$0"
    exit 0
    ;;
  *)
    printf 'Usage: %s [--restart]\n' "$0" >&2
    exit 2
    ;;
esac

native_dev_lock
trap 'native_dev_unlock' EXIT
# Generate/read runtime secrets only while holding the stack lock so concurrent starts never diverge.
# shellcheck source=native-dev-runtime-env.sh
source "${SCRIPT_DIR}/native-dev-runtime-env.sh"

for cmd in curl node pnpm redis-server redis-cli ps; do
  command -v "${cmd}" > /dev/null 2>&1 || native_dev_die "required command not found: ${cmd}"
done
[[ -n "${NATIVE_DEV_PG_BIN}" && -x "${NATIVE_DEV_PG_BIN}/initdb" ]] \
  || native_dev_die "PostgreSQL binaries (initdb/pg_ctl/psql) not found; install PostgreSQL or set VANBLOG_NATIVE_PG_BIN"
[[ -d "${ROOT_DIR}/node_modules" ]] \
  || native_dev_die "dependencies are missing; run: pnpm install --frozen-lockfile"

if ((RESTART)); then
  native_dev_stop_all || native_dev_die "could not stop the previous stack"
fi

"${SCRIPT_DIR}/native-dev-install-caddy.sh"
[[ -x "${NATIVE_DEV_CADDY_BIN}" ]] || native_dev_die "caddy binary not found: ${NATIVE_DEV_CADDY_BIN}"

preflight_port() {
  local name="$1" port="$2" tracked="$3"
  if [[ "${tracked}" == "yes" ]]; then
    return 0
  fi
  if native_dev_port_in_use "${port}"; then
    native_dev_warn "${name} needs port ${port}, but it is already in use:"
    native_dev_port_listeners "${port}" >&2
    return 1
  fi
}

tracked() { native_dev_svc_pid "$1" > /dev/null 2>&1 && echo yes || echo no; }

preflight_failed=0
pg_tracked=no
native_dev_pg_running && pg_tracked=yes
preflight_port postgres "${POSTGRES_PORT}" "${pg_tracked}" || preflight_failed=1
preflight_port redis "${REDIS_PORT}" "$(tracked redis)" || preflight_failed=1
preflight_port "website control" "${WEBSITE_CONTROL_PORT}" "$(tracked website)" || preflight_failed=1
preflight_port website "${WEBSITE_PORT}" "$(tracked website)" || preflight_failed=1
preflight_port server "${SERVER_PORT}" "$(tracked server)" || preflight_failed=1
preflight_port admin "${ADMIN_PORT}" "$(tracked admin)" || preflight_failed=1
preflight_port proxy "${NATIVE_DEV_HTTP_PORT}" "$(tracked proxy)" || preflight_failed=1
((preflight_failed == 0)) || native_dev_die "port conflicts detected; nothing was started"

# --- PostgreSQL and Redis -------------------------------------------------
native_dev_pg_start
native_dev_pg_ensure_database

if native_dev_svc_pid redis > /dev/null; then
  native_dev_log "redis is already running"
else
  native_dev_start_service redis "${NATIVE_DEV_REDIS_DIR}" "${NATIVE_DEV_LOG_DIR}/redis.log" \
    redis-server --port "${REDIS_PORT}" --bind 127.0.0.1 --protected-mode yes \
    --dir "${NATIVE_DEV_REDIS_DIR}" --appendonly yes --logfile ""
fi
native_dev_wait_tcp redis "${REDIS_PORT}" 30 redis

# --- Style Engine & Markdown Plugins --------------------------------------
native_dev_log "building @vanblog/style-engine"
(cd "${ROOT_DIR}" && pnpm --filter @vanblog/style-engine build) \
  || native_dev_die "failed to build @vanblog/style-engine"
native_dev_log "building @vanblog/markdown-plugins"
(cd "${ROOT_DIR}" && pnpm --filter @vanblog/markdown-plugins build) \
  || native_dev_die "failed to build @vanblog/markdown-plugins"

# --- Website --------------------------------------------------------------
node "${SCRIPT_DIR}/native-dev-guard.mjs" --snapshot "${ROOT_DIR}" \
  || native_dev_die "cannot snapshot workspace guard state"
if native_dev_svc_pid website > /dev/null; then
  native_dev_log "website runner is already running"
else
  # shellcheck disable=SC2086
  native_dev_start_service website "${ROOT_DIR}" "${NATIVE_DEV_LOG_DIR}/website.log" \
    env PORT="${WEBSITE_PORT}" WEBSITE_CONTROL_PORT="${WEBSITE_CONTROL_PORT}" HOST_RUNNER_AUTO_START=false \
    ${NATIVE_DEV_AGENT_ENV_CLEAN} \
    node "${ROOT_DIR}/scripts/host-website-runner.cjs"
fi
control_url="http://127.0.0.1:${WEBSITE_CONTROL_PORT}"
native_dev_wait_http "website control" "${control_url}/health" 60 website
if native_dev_curl "${control_url}/health" | grep -q '"running":true'; then
  native_dev_log "website dev server is already running"
else
  native_dev_log "requesting website dev server start"
  native_dev_curl -X POST "${control_url}/restart" -H 'content-type: application/json' \
    -H "x-vanblog-control-token: ${VANBLOG_ISR_TOKEN:-${VANBLOG_SHARED_SECRET}}" -d '{}' > /dev/null
fi
native_dev_wait_tcp website "${WEBSITE_PORT}" "${START_TIMEOUT}" website
if native_dev_svc_pid guard > /dev/null; then
  native_dev_log "workspace guard is already running"
else
  native_dev_start_service guard "${ROOT_DIR}" "${NATIVE_DEV_LOG_DIR}/guard.log" \
    node "${SCRIPT_DIR}/native-dev-guard.mjs" --watch
fi

# --- Server ---------------------------------------------------------------
if native_dev_svc_pid server > /dev/null; then
  native_dev_log "server is already running"
else
  native_dev_start_service server "${ROOT_DIR}" "${NATIVE_DEV_LOG_DIR}/server.log" \
    env NODE_ENV=development pnpm --filter @vanblog/server dev
fi
native_dev_wait_http server "http://127.0.0.1:${SERVER_PORT}/swagger" "${START_TIMEOUT}" server

# --- Admin ----------------------------------------------------------------
if native_dev_svc_pid admin > /dev/null; then
  native_dev_log "admin is already running"
else
  native_dev_start_service admin "${ROOT_DIR}" "${NATIVE_DEV_LOG_DIR}/admin.log" \
    env PORT="${ADMIN_PORT}" BROWSER=none EEE=production pnpm --filter @vanblog/admin start
fi
native_dev_wait_http admin "http://127.0.0.1:${ADMIN_PORT}/" "${START_TIMEOUT}" admin

# --- Reverse proxy --------------------------------------------------------
if native_dev_svc_pid proxy > /dev/null; then
  native_dev_log "proxy is already running"
else
  native_dev_start_service proxy "${NATIVE_DEV_DIR}" "${NATIVE_DEV_LOG_DIR}/proxy.log" \
    env XDG_CONFIG_HOME="${NATIVE_DEV_RUNTIME_DIR}/caddy/config" XDG_DATA_HOME="${NATIVE_DEV_RUNTIME_DIR}/caddy/data" \
    "${NATIVE_DEV_CADDY_BIN}" run --config "${NATIVE_DEV_DIR}/Caddyfile" --adapter caddyfile
fi
native_dev_wait_http proxy "http://127.0.0.1:${NATIVE_DEV_HTTP_PORT}/" "${START_TIMEOUT}" proxy

cat <<EOF
[native-dev] ready
- proxy:    http://127.0.0.1:${NATIVE_DEV_HTTP_PORT}   (admin at /admin/)
- server:   http://127.0.0.1:${SERVER_PORT}
- website:  http://127.0.0.1:${WEBSITE_PORT}  (control 127.0.0.1:${WEBSITE_CONTROL_PORT})
- admin:    http://127.0.0.1:${ADMIN_PORT}
- postgres: 127.0.0.1:${POSTGRES_PORT}  redis: 127.0.0.1:${REDIS_PORT}
- logs:     ${NATIVE_DEV_LOG_DIR}
EOF
