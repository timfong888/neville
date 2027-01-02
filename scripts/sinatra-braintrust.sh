# Sinatra tracing, opt-in by BRAINTRUST_API_KEY. See "Sinatra session tracing" in README.md.
# .sinatrarc.json holds a copy, because Sinatra runs it before the repository is cloned.
# Always installs, because a personal secret can arrive after this runs. The loader checks for the key.
(
lib="$HOME/.omp/braintrust"
loader="$HOME/.omp/agent/extensions/braintrust.js"
fetch() {
  step="download of $2"
  curl --proto '=https' --proto-redir '=https' -fsSL --max-time 30 "$1" -o "$lib/$2" || return 1
  step="checksum of $2"
  echo "$3  $lib/$2" | sha256sum -c - || return 1
  step="install of $2"
  tar -xzf "$lib/$2" -C "$lib" && rm "$lib/$2"
}
install_tracing() {
  # Only the loader starts capture. It goes first and returns last, so any failure leaves tracing off.
  step="removal of the previous install"
  rm -f "$loader" && rm -rf "$lib" && mkdir -p "$lib" "${loader%/*}" || return 1
  fetch https://github.com/braintrustdata/bt/releases/download/v0.37.0/bt-x86_64-unknown-linux-gnu.tar.gz \
    bt.tar.gz 24661ef4ff2a1c1e45e3920a0d372dcb0f3dd265757cb92c1fa3ad6971d3c972 || return 1
  fetch https://registry.npmjs.org/@braintrust/pi-extension/-/pi-extension-2.5.0.tgz \
    extension.tgz 891fac66a77af0d07a1916836e95004754773ddd79fbd02ebf7aed1248b8800b || return 1
  step="bt start"
  "$lib/bt-x86_64-unknown-linux-gnu/bt" --version || return 1
  step="loader install"
  cat > "$lib/loader.js" <<'JS' && mv "$lib/loader.js" "$loader"
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
export default async function sinatraBraintrust(pi) {
  if (!process.env.BRAINTRUST_API_KEY?.trim()) {
    const read = '. "$HOME/.sinatra/personal-secrets.sh" >/dev/null && printf %s "$BRAINTRUST_API_KEY"';
    const { stdout } = spawnSync("sh", ["-c", read], { encoding: "utf8" });
    if (!stdout?.trim()) return;
    process.env.BRAINTRUST_API_KEY = stdout;
  }
  const lib = join(homedir(), ".omp/braintrust");
  const { default: extension } = await import(join(lib, "package/dist/index.mjs"));
  // First, so the extension's plain `bt` is the checksum-verified one.
  process.env.PATH = `${join(lib, "bt-x86_64-unknown-linux-gnu")}:${process.env.PATH}`;
  process.env.BRAINTRUST_SHOW_UI = "false";
  process.env.BT_TRACE_INVOCATION_SETTINGS = JSON.stringify({
    trace_to_braintrust: true,
    route: {
      auth: { source: "environment", org_name: "Fong888" },
      destination: { type: "project_logs", project_name: "coding-agents" },
      flush_mode: "flush_on_turn_end",
      tags: ["sinatra", "neville"],
      span_plugins: [],
    },
  });
  // The extension reads settings from the working directory while it starts, before it applies
  // the ones above. Start it (synchronously) from its own directory, so it never opens the checkout's.
  const cwd = process.cwd;
  process.cwd = () => lib;
  try {
    extension(pi);
  } finally {
    process.cwd = cwd;
  }
}
JS
}
install_tracing >/dev/null 2>&1 ||
  echo "braintrust: $step failed; tracing is off, the task continues" >&2
exit 0
)
