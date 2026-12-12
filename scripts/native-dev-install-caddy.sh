#!/usr/bin/env bash
# Ensures a Caddy binary is available for the native dev reverse proxy.
# Uses `caddy` on PATH when present; otherwise downloads and checksum-verifies
# an official release binary into NATIVE_DEV_BIN_DIR.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native-dev-env.sh
source "${SCRIPT_DIR}/native-dev-env.sh"
# shellcheck source=native-dev-lib.sh
source "${SCRIPT_DIR}/native-dev-lib.sh"

CADDY_VERSION="${CADDY_VERSION:-2.11.2}"

if [[ -x "${NATIVE_DEV_CADDY_BIN}" && "${1:-}" != "--force" ]]; then
  native_dev_log "caddy ready: ${NATIVE_DEV_CADDY_BIN} ($("${NATIVE_DEV_CADDY_BIN}" version))"
  exit 0
fi

os="$(uname -s | tr '[:upper:]' '[:lower:]')"
arch="$(uname -m)"
case "${arch}" in
  x86_64 | amd64) arch="amd64" ;;
  arm64 | aarch64) arch="arm64" ;;
  *) native_dev_die "unsupported CPU architecture for auto-downloading Caddy: ${arch}" ;;
esac
case "${os}" in
  linux | darwin) ;;
  *) native_dev_die "unsupported OS for auto-downloading Caddy: ${os}" ;;
esac

CADDY_ARCHIVE="caddy_${CADDY_VERSION}_${os}_${arch}.tar.gz"
CADDY_CHECKSUMS="caddy_${CADDY_VERSION}_checksums.txt"
CADDY_BASE_URL="https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}"
CADDY_TARGET="${NATIVE_DEV_BIN_DIR}/caddy"

mkdir -p "${NATIVE_DEV_BIN_DIR}"
download_dir="$(mktemp -d "${NATIVE_DEV_RUNTIME_DIR}/caddy-download.XXXXXX")"
extract_dir="$(mktemp -d "${NATIVE_DEV_RUNTIME_DIR}/caddy-extract.XXXXXX")"
trap 'rm -rf "${download_dir}" "${extract_dir}"' EXIT

native_dev_log "downloading Caddy v${CADDY_VERSION} (${os}/${arch})"
for file in "${CADDY_ARCHIVE}" "${CADDY_CHECKSUMS}"; do
  curl -fsSL --retry 3 --max-time 600 \
    -o "${download_dir}/${file}" "${CADDY_BASE_URL}/${file}" \
    || native_dev_die "failed to download ${CADDY_BASE_URL}/${file}"
done

(
  cd "${download_dir}"
  grep -F " ${CADDY_ARCHIVE}" "${CADDY_CHECKSUMS}" > expected.sum
  [[ -s expected.sum ]] || exit 1
  if command -v sha512sum > /dev/null 2>&1; then
    if [[ "$(cut -d' ' -f1 expected.sum | head -n 1 | tr -d '\n' | wc -c)" == "128" ]]; then
      sha512sum -c expected.sum > /dev/null
    else
      sha256sum -c expected.sum > /dev/null
    fi
  elif command -v shasum > /dev/null 2>&1; then
    shasum -c expected.sum > /dev/null
  else
    native_dev_warn "neither sha512sum nor shasum is installed to verify ${CADDY_ARCHIVE}"
    exit 1
  fi
) || native_dev_die "checksum verification failed for ${CADDY_ARCHIVE}"

tar -xzf "${download_dir}/${CADDY_ARCHIVE}" -C "${extract_dir}" caddy
install -m 0755 "${extract_dir}/caddy" "${CADDY_TARGET}"
export NATIVE_DEV_CADDY_BIN="${CADDY_TARGET}"
native_dev_log "installed ${CADDY_TARGET}: $("${CADDY_TARGET}" version)"
