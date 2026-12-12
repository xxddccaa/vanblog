#!/usr/bin/env bash
# Reports the state of the native (no-Docker) VanBlog dev stack.
# Exit code 0 only when every service is up.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native-dev-env.sh
source "${SCRIPT_DIR}/native-dev-env.sh" || exit 1
# shellcheck source=native-dev-lib.sh
source "${SCRIPT_DIR}/native-dev-lib.sh" || exit 1

all_up=1

row() { printf '%-16s %-9s %-7s %-10s %s\n' "$@"; }

classify() {
  local tracked="$1" healthy="$2" port="$3"
  if [[ "${tracked}" == "yes" && "${healthy}" == "yes" ]]; then
    echo up
  elif [[ "${tracked}" == "yes" ]]; then
    echo unhealthy
  elif native_dev_port_in_use "${port}"; then
    echo foreign
  else
    echo down
  fi
}

report() {
  local name="$1" pid="$2" port="$3" tracked="$4" healthy="$5" detail="$6" state
  state="$(classify "${tracked}" "${healthy}" "${port}")"
  [[ "${state}" == "up" ]] || all_up=0
  [[ "${state}" != "foreign" ]] || detail="port held by an unmanaged process"
  row "${name}" "${pid:--}" "${port}" "${state}" "${detail}"
}

row service pid port state detail

pg_pid=""
pg_tracked=no
pg_healthy=no
if native_dev_pg_running; then
  pg_tracked=yes
  pg_pid="$(head -n 1 "${NATIVE_DEV_PG_DATA}/postmaster.pid" 2> /dev/null || true)"
  if [[ -n "${NATIVE_DEV_PG_BIN}" && -x "${NATIVE_DEV_PG_BIN}/pg_isready" ]]; then
    "${NATIVE_DEV_PG_BIN}/pg_isready" -q -h 127.0.0.1 -p "${POSTGRES_PORT}" && pg_healthy=yes
  elif native_dev_port_open "${POSTGRES_PORT}"; then
    pg_healthy=yes
  fi
fi
report postgres "${pg_pid}" "${POSTGRES_PORT}" "${pg_tracked}" "${pg_healthy}" "data ${NATIVE_DEV_PG_DATA}"

redis_pid="$(native_dev_svc_pid redis 2> /dev/null || true)"
redis_healthy=no
[[ "$(redis-cli -h 127.0.0.1 -p "${REDIS_PORT}" ping 2> /dev/null || true)" == "PONG" ]] && redis_healthy=yes
report redis "${redis_pid}" "${REDIS_PORT}" "$([[ -n "${redis_pid}" ]] && echo yes || echo no)" "${redis_healthy}" ""

for entry in "website:${WEBSITE_PORT}" "server:${SERVER_PORT}" "admin:${ADMIN_PORT}" "proxy:${NATIVE_DEV_HTTP_PORT}" "guard:-"; do
  name="${entry%%:*}"
  port="${entry##*:}"
  pid="$(native_dev_svc_pid "${name}" 2> /dev/null || true)"
  healthy=no
  if [[ "${port}" == "-" ]]; then
    [[ -n "${pid}" ]] && healthy=yes
    port="-"
  else
    native_dev_port_open "${port}" && healthy=yes
  fi
  detail=""
  if [[ "${name}" == "website" ]]; then
    detail="control 127.0.0.1:${WEBSITE_CONTROL_PORT}"
    native_dev_port_open "${WEBSITE_CONTROL_PORT}" || detail="control port ${WEBSITE_CONTROL_PORT} not listening"
  fi
  report "${name}" "${pid}" "${port}" "$([[ -n "${pid}" ]] && echo yes || echo no)" "${healthy}" "${detail}"
done

if native_dev_port_open "${NATIVE_DEV_HTTP_PORT}"; then
  echo
  echo "probes via 127.0.0.1:${NATIVE_DEV_HTTP_PORT}:"
  for path in / /admin /admin/ /api/public/meta; do
    code="$(curl --noproxy '*' -s -o /dev/null --max-time 10 -w '%{http_code}' "http://127.0.0.1:${NATIVE_DEV_HTTP_PORT}${path}" || true)"
    printf '  %-20s %s\n' "${path}" "${code:-000}"
  done
fi

((all_up == 1))
