#!/usr/bin/env bash
# Environment defaults for the native (no-Docker) VanBlog dev stack.
# Safe to source from an interactive shell when running pnpm tests or scripts.
# Do not enable `set -e` or call `exit` here.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NATIVE_DEV_DIR="${VANBLOG_NATIVE_DIR:-${ROOT_DIR}/tests/native-dev}"
export ROOT_DIR NATIVE_DEV_DIR

export NATIVE_DEV_RUNTIME_DIR="${VANBLOG_NATIVE_RUNTIME_DIR:-${NATIVE_DEV_DIR}/runtime}"
export NATIVE_DEV_BIN_DIR="${VANBLOG_NATIVE_BIN_DIR:-${NATIVE_DEV_RUNTIME_DIR}/bin}"
export NATIVE_DEV_LOG_DIR="${NATIVE_DEV_LOG_DIR:-${NATIVE_DEV_RUNTIME_DIR}/log}"
export NATIVE_DEV_PID_DIR="${NATIVE_DEV_PID_DIR:-${NATIVE_DEV_RUNTIME_DIR}/pids}"
export NATIVE_DEV_SECRET_DIR="${NATIVE_DEV_SECRET_DIR:-${NATIVE_DEV_RUNTIME_DIR}/secrets}"
export NATIVE_DEV_PG_DATA="${VANBLOG_NATIVE_PG_DATA:-${NATIVE_DEV_RUNTIME_DIR}/postgres}"
export NATIVE_DEV_PG_RUN_DIR="${VANBLOG_NATIVE_PG_RUN_DIR:-${NATIVE_DEV_RUNTIME_DIR}/pg-run}"
export NATIVE_DEV_REDIS_DIR="${VANBLOG_NATIVE_REDIS_DIR:-${NATIVE_DEV_RUNTIME_DIR}/redis}"
export NATIVE_DEV_GUARD_DIR="${VANBLOG_NATIVE_GUARD_DIR:-${NATIVE_DEV_RUNTIME_DIR}/workspace-guard}"

detect_pg_bin() {
  if [[ -n "${VANBLOG_NATIVE_PG_BIN:-}" ]]; then
    printf '%s' "${VANBLOG_NATIVE_PG_BIN}"
    return 0
  fi
  if command -v initdb > /dev/null 2>&1; then
    dirname "$(command -v initdb)"
    return 0
  fi
  local candidate
  for candidate in \
    /usr/lib/postgresql/17/bin \
    /usr/lib/postgresql/16/bin \
    /usr/lib/postgresql/15/bin \
    /usr/lib/postgresql/14/bin \
    /opt/homebrew/opt/postgresql@17/bin \
    /opt/homebrew/opt/postgresql@16/bin \
    /opt/homebrew/opt/postgresql@15/bin \
    /usr/local/opt/postgresql@17/bin \
    /usr/local/opt/postgresql@16/bin; do
    if [[ -x "${candidate}/initdb" ]]; then
      printf '%s' "${candidate}"
      return 0
    fi
  done
  printf '%s' ""
}

NATIVE_DEV_PG_BIN="$(detect_pg_bin)"
export NATIVE_DEV_PG_BIN

detect_caddy_bin() {
  if [[ -n "${VANBLOG_NATIVE_CADDY_BIN:-}" ]]; then
    printf '%s' "${VANBLOG_NATIVE_CADDY_BIN}"
    return 0
  fi
  if command -v caddy > /dev/null 2>&1; then
    command -v caddy
    return 0
  fi
  printf '%s' "${NATIVE_DEV_BIN_DIR}/caddy"
}

NATIVE_DEV_CADDY_BIN="$(detect_caddy_bin)"
export NATIVE_DEV_CADDY_BIN

# Default ports avoid common host PostgreSQL/Redis/app listeners while keeping
# the unified reverse-proxy entrypoint at 18080.
export POSTGRES_PORT="${POSTGRES_PORT:-25432}"
export REDIS_PORT="${REDIS_PORT:-16379}"
export WEBSITE_CONTROL_PORT="${WEBSITE_CONTROL_PORT:-13011}"
# App dev scripts bind fixed ports 3000/3001/3002 (and admin proxy targets them).
if [[ -n "${SERVER_PORT:-}" && "${SERVER_PORT}" != "3000" ]] \
  || [[ -n "${WEBSITE_PORT:-}" && "${WEBSITE_PORT}" != "3001" ]] \
  || [[ -n "${ADMIN_PORT:-}" && "${ADMIN_PORT}" != "3002" ]]; then
  printf '[native-dev] ERROR: SERVER_PORT=3000, WEBSITE_PORT=3001, and ADMIN_PORT=3002 are fixed to match app dev scripts\n' >&2
  return 1 2> /dev/null || exit 1
fi
export SERVER_PORT=3000
export WEBSITE_PORT=3001
export ADMIN_PORT=3002
export NATIVE_DEV_HTTP_PORT="${NATIVE_DEV_HTTP_PORT:-18080}"
export HOST_DEV_HTTP_PORT="${NATIVE_DEV_HTTP_PORT}"

export NATIVE_DEV_PG_USER="${NATIVE_DEV_PG_USER:-postgres}"
export NATIVE_DEV_PG_PASSWORD="${NATIVE_DEV_PG_PASSWORD:-postgres}"
export NATIVE_DEV_PG_DATABASE="${NATIVE_DEV_PG_DATABASE:-vanblog}"
export VANBLOG_DEV_ADMIN_USERNAME="${VANBLOG_DEV_ADMIN_USERNAME:-admin}"
export VANBLOG_DEV_ADMIN_PASSWORD="${VANBLOG_DEV_ADMIN_PASSWORD:-admin123}"

# Generate a per-runtime random secret (0600) on first access.
native_dev_secret() {
  local name="$1"
  local file="${NATIVE_DEV_SECRET_DIR}/${name}"
  if [[ ! -s "${file}" ]]; then
    mkdir -p "${NATIVE_DEV_SECRET_DIR}"
    chmod 0700 "${NATIVE_DEV_SECRET_DIR}"
    (umask 077 && node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))" > "${file}")
  fi
  cat "${file}"
}

mkdir -p \
  "${NATIVE_DEV_LOG_DIR}" \
  "${NATIVE_DEV_PID_DIR}" \
  "${NATIVE_DEV_REDIS_DIR}" \
  "${NATIVE_DEV_RUNTIME_DIR}/data/static" \
  "${NATIVE_DEV_RUNTIME_DIR}/codeRunner" \
  "${NATIVE_DEV_RUNTIME_DIR}/pluginRunner" \
  "${NATIVE_DEV_RUNTIME_DIR}/caddy"

export COREPACK_ENABLE_DOWNLOAD_PROMPT="${COREPACK_ENABLE_DOWNLOAD_PROMPT:-0}"
export COREPACK_ENABLE_AUTO_PIN="${COREPACK_ENABLE_AUTO_PIN:-0}"

# Never route loopback service traffic through an outbound proxy.
case ",${NO_PROXY:-}," in
  *,127.0.0.1,*) ;;
  *) export NO_PROXY="127.0.0.1,localhost,::1${NO_PROXY:+,${NO_PROXY}}" ;;
esac
export no_proxy="${NO_PROXY}"
