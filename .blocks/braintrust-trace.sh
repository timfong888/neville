#!/bin/bash
# Pilot: send Blocks coding-agent sessions (Claude Code, Codex) to Braintrust.
# Does nothing unless BRAINTRUST_API_KEY is set in the Blocks environment variables.
# Never fails the session: every step only warns.
# Traces include prompts, tool inputs and outputs and file contents. To stop the
# pilot, delete the BRAINTRUST_API_KEY variable in Blocks. New sessions then stay
# untraced; a session already running keeps tracing until it ends.
set -eo pipefail

if [[ -z "${BRAINTRUST_API_KEY:-}" ]]; then
  echo "braintrust: no API key, tracing off"
  exit 0
fi

project="${BRAINTRUST_TRACE_PROJECT:-coding-agents}"

if ! command -v bt >/dev/null 2>&1; then
  _bt_install_tmp="$(mktemp)" || { echo "braintrust: mktemp failed, tracing off"; exit 0; }
  # Fetch the versioned release installer itself, not the bt.dev bootstrap, which
  # downloads and runs it unchecked. It verifies the bt archive's own checksum.
  _bt_version="${BT_VERSION:-0.37.0}"
  curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL --max-time 15 \
    "https://github.com/braintrustdata/bt/releases/download/v${_bt_version}/bt-installer.sh" \
    -o "$_bt_install_tmp" || {
    echo "braintrust: CLI download failed, tracing off"
    rm -f "$_bt_install_tmp"
    exit 0
  }
  # Hash of bt-installer.sh for 0.37.0. Changing BT_VERSION needs BT_INSTALLER_SHA256 too.
  _bt_expected_sha="${BT_INSTALLER_SHA256:-d3cb9911dc18166897b8692f56d78b76a360ef9be09f1e575daac7fdc33f189a}"
  echo "${_bt_expected_sha}  ${_bt_install_tmp}" | sha256sum -c - || {
    echo "braintrust: installer checksum mismatch, tracing off"
    rm -f "$_bt_install_tmp"
    exit 0
  }
  # Pin the destination, so the copy linked below is the one installed here.
  env -u BT_INSTALL_DIR -u CARGO_DIST_FORCE_INSTALL_DIR -u BT_UNMANAGED_INSTALL \
    XDG_BIN_HOME="$HOME/.local/bin" \
    bash "$_bt_install_tmp" || {
    echo "braintrust: CLI install failed, tracing off"
    rm -f "$_bt_install_tmp"
    exit 0
  }
  rm -f "$_bt_install_tmp"
fi

# A bt already on PATH is used as it is. Only the installer's own copy in
# ~/.local/bin is ever linked with sudo or added to PATH.
bt_path="$(command -v bt || { [[ -x "$HOME/.local/bin/bt" ]] && echo "$HOME/.local/bin/bt"; } || true)"
if [[ -z "$bt_path" ]]; then
  echo "braintrust: CLI not found after install, tracing off"
  exit 0
fi
if [[ "$bt_path" == "$HOME/.local/bin/bt" ]]; then
  sudo ln -sf "$bt_path" /usr/local/bin/bt 2>/dev/null || {
    _bt_dir="$(dirname "$bt_path")"
    export PATH="$_bt_dir:$PATH"
    # Persist the PATH change so hooks and later processes in this session find bt.
    grep -qF "$_bt_dir" "$HOME/.bashrc" 2>/dev/null ||
      echo "export PATH=\"$_bt_dir:\$PATH\"" >> "$HOME/.bashrc" 2>/dev/null || true
  }
fi
bt --version || echo "braintrust: bt --version failed, continuing"

_repo_tag="$(git remote get-url origin 2>/dev/null | sed 's|.*/||;s|\.git$||' || echo unknown)"
for agent in claude codex; do
  bt trace enable "$agent" --project "$project" --tag blocks --tag "${_repo_tag}" ||
    echo "braintrust: could not enable $agent tracing"
  bt trace doctor "$agent" || echo "braintrust: doctor check failed for $agent"
done
