#!/bin/bash
# Pilot: send Blocks coding-agent sessions (Claude Code, Codex) to Braintrust.
# Does nothing unless BRAINTRUST_API_KEY is set in the Blocks environment variables.
# Never fails the session: every step only warns.
# Traces include prompts, tool inputs and outputs and file contents. To stop the
# pilot, delete the BRAINTRUST_API_KEY variable in Blocks.
set -eo pipefail

if [[ -z "${BRAINTRUST_API_KEY:-}" ]]; then
  echo "braintrust: no API key, tracing off"
  exit 0
fi

project="${BRAINTRUST_TRACE_PROJECT:-coding-agents}"

if ! command -v bt >/dev/null 2>&1; then
  _bt_install_tmp="$(mktemp)"
  curl --proto '=https' --tlsv1.2 -fsSL --max-time 15 \
    https://bt.dev/cli/install.sh -o "$_bt_install_tmp" || {
    echo "braintrust: CLI download failed, tracing off"
    rm -f "$_bt_install_tmp"
    exit 0
  }
  if [[ -n "${BT_INSTALLER_SHA256:-}" ]]; then
    echo "${BT_INSTALLER_SHA256}  ${_bt_install_tmp}" | sha256sum -c - || {
      echo "braintrust: installer checksum mismatch, tracing off"
      rm -f "$_bt_install_tmp"
      exit 0
    }
  fi
  bash "$_bt_install_tmp" --version "${BT_VERSION:-0.37.0}" || {
    echo "braintrust: CLI install failed, tracing off"
    rm -f "$_bt_install_tmp"
    exit 0
  }
  rm -f "$_bt_install_tmp"
fi

# The installer uses ~/.local/bin. The agent's hooks need bt on the system PATH.
bt_path="$(command -v bt || find "$HOME" -maxdepth 4 -type f -name bt -perm -u+x 2>/dev/null | head -n 1 || true)"
if [[ -z "$bt_path" ]]; then
  echo "braintrust: CLI not found after install, tracing off"
  exit 0
fi
if [[ "$bt_path" != /usr/local/bin/bt ]]; then
  sudo ln -sf "$bt_path" /usr/local/bin/bt 2>/dev/null ||
    export PATH="$(dirname "$bt_path"):$PATH"
fi
bt --version || true

_repo_tag="$(git remote get-url origin 2>/dev/null | sed 's|.*/||;s|\.git$||' || echo unknown)"
for agent in claude codex; do
  bt trace enable "$agent" --project "$project" --tag "blocks,${_repo_tag}" ||
    echo "braintrust: could not enable $agent tracing"
  bt trace doctor "$agent" || echo "braintrust: doctor check failed for $agent"
done
