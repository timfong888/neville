#!/bin/bash
# Opt-in Sinatra tracing. Never persist credentials or fail the coding task.
[[ -n "${BRAINTRUST_API_KEY:+set}" ]] || exit 0
set -euo pipefail
step=prepare
tmp=
trap 'status=$?; [[ -z "$tmp" ]] || rm -rf -- "$tmp" 2>/dev/null || true; if (( status != 0 )); then printf "braintrust: %s failed; continuing without setup\n" "$step" >&2; fi; exit 0' EXIT

[[ "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]]
tmp="$(mktemp -d)"
step=download
curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL --max-time 20 \
  https://github.com/braintrustdata/bt/releases/download/v0.37.0/bt-x86_64-unknown-linux-gnu.tar.gz \
  -o "$tmp/bt.tar.gz" >/dev/null 2>&1
step=checksum
printf '%s  %s\n' 24661ef4ff2a1c1e45e3920a0d372dcb0f3dd265757cb92c1fa3ad6971d3c972 "$tmp/bt.tar.gz" |
  sha256sum -c - >/dev/null 2>&1
step=install
tar -xzf "$tmp/bt.tar.gz" -C "$tmp" >/dev/null 2>&1
install -m 755 "$tmp/bt-x86_64-unknown-linux-gnu/bt" /usr/local/bin/bt >/dev/null 2>&1
step=extension
timeout 60 omp install npm:@braintrust/pi-extension@2.5.0 >/dev/null 2>&1
# The trusted invocation route is supplied before agent startup by .sinatrarc.
# Do not enable persistent tracing: it would honor executable checkout settings.
printf 'braintrust: Sinatra tracing installed\n'
