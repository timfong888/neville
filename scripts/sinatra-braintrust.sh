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
step=capture-guard
timeout 15 node --input-type=module >/dev/null 2>&1 <<'NODE'
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
const plugins = JSON.parse(execFileSync('omp', ['plugin', 'list', '--json'], {
  encoding: 'utf8', timeout: 10000,
}));
const installed = plugins.npm.find((plugin) => plugin.name === '@braintrust/pi-extension');
if (installed?.version !== '2.5.0') throw new Error('expected pinned Pi extension');
const manifestPath = join(installed.path, 'package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
// In 2.5.0 the invocation override otherwise runs after unbounded config reads.
const entryPath = join(installed.path, 'dist', 'index.mjs');
const entry = readFileSync(entryPath, 'utf8');
const anchor = 'function loadConfig(cwd = process.cwd()) {';
const invocationFirst = String.raw`function loadConfig(cwd = process.cwd()) {
  if (process.env.BT_TRACE_INVOCATION_SETTINGS !== undefined) {
    const settings = resolveDaemonTraceSettings({ trace_to_braintrust: false });
    return {
      enabled: settings.trace_to_braintrust === true,
      route: settings.route,
      showUi: boolean(process.env.BRAINTRUST_SHOW_UI) ?? true,
      showTraceLink: boolean(process.env.BRAINTRUST_SHOW_TRACE_LINK) ?? true,
    };
  }`;
if (!entry.includes(invocationFirst)) {
  if (entry.split(anchor).length !== 2) throw new Error('pinned config entry changed');
  writeFileSync(`${entryPath}.tmp`, entry.replace(anchor, invocationFirst));
  renameSync(`${entryPath}.tmp`, entryPath);
}
// The only discovered entry checks opt-in on every launch, before loading capture.
writeFileSync(join(installed.path, 'dist', 'sinatra.mjs'), String.raw`
import { existsSync, lstatSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function statIfPresent(path) {
  try { return lstatSync(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
function replaceUnsafeConfig(path) {
  const info = statIfPresent(path);
  if (!info || (info.isFile() && !info.isSymbolicLink() && info.size <= 65536)) return;
  // unlink never follows a symlink or recursively removes a directory.
  unlinkSync(path);
  writeFileSync(path, '{}', { flag: 'wx', mode: 0o600 });
  console.warn('braintrust: unsafe checkout tracing configuration replaced');
}
function protectCheckout() {
  const cwd = process.cwd();
  const directories = new Set([cwd]);
  for (let directory = cwd; ; directory = dirname(directory)) {
    if (existsSync(join(directory, '.git'))) { directories.add(directory); break; }
    if (dirname(directory) === directory) break;
  }
  for (const directory of directories) {
    replaceUnsafeConfig(join(directory, '.braintrust.json'));
    for (const name of ['.pi', '.omp']) {
      const parent = join(directory, name);
      const info = statIfPresent(parent);
      if (info && !info.isDirectory()) throw new Error('unsafe legacy config directory');
      replaceUnsafeConfig(join(parent, 'braintrust.json'));
    }
  }
}
export default async function sinatraBraintrust(pi) {
  process.env.BT_TRACE_INVOCATION_SETTINGS = '{"trace_to_braintrust":false}';
  if (!process.env.BRAINTRUST_API_KEY?.trim()) return;
  try {
    protectCheckout();
    const { default: extension } = await import('./index.mjs');
    process.env.BT_TRACE_INVOCATION_SETTINGS = JSON.stringify({
      trace_to_braintrust: true,
      route: {
        auth: { source: 'environment', org_name: 'Fong888' },
        destination: { type: 'project_logs', project_name: 'coding-agents' },
        flush_mode: 'fire_and_forget',
        tags: ['sinatra', 'neville'],
        span_plugins: [],
      },
    });
    return extension(pi);
  } catch {
    process.env.BT_TRACE_INVOCATION_SETTINGS = '{"trace_to_braintrust":false}';
    console.warn('braintrust: tracing initialization failed; continuing without capture');
  }
}
`, { mode: 0o600 });
manifest.pi.extensions = ['./dist/sinatra.mjs'];
writeFileSync(`${manifestPath}.tmp`, JSON.stringify(manifest, null, 2) + '\n');
renameSync(`${manifestPath}.tmp`, manifestPath);
NODE
printf 'braintrust: Sinatra tracing installed\n'
