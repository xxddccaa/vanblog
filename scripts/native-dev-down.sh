#!/usr/bin/env bash
# Stops the native (no-Docker) VanBlog dev stack while preserving data in runtime/.
# Usage: native-dev-down.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native-dev-env.sh
source "${SCRIPT_DIR}/native-dev-env.sh"
# shellcheck source=native-dev-lib.sh
source "${SCRIPT_DIR}/native-dev-lib.sh"

case "${1:-}" in
  "") ;;
  -h | --help)
    printf 'Usage: %s\n' "$0"
    exit 0
    ;;
  *)
    printf 'Usage: %s\n' "$0" >&2
    exit 2
    ;;
esac

native_dev_lock
trap 'native_dev_unlock' EXIT

status=0
native_dev_stop_all || status=1
node "${SCRIPT_DIR}/native-dev-guard.mjs" --restore || status=1

if ((status != 0)); then
  native_dev_warn "stack stopped with errors; see the messages above"
  exit 1
fi
native_dev_log "stack stopped"
