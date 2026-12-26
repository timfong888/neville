import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const self = fileURLToPath(import.meta.url);

// Exercise the installed, pinned extension, not a copy of its config resolver.
if (process.argv[2] === '--capture') {
  const routes = [];
  const requests = [];
  const server = createServer((socket) => {
    let input = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      input += chunk;
      let end;
      while ((end = input.indexOf('\n')) !== -1) {
        const request = JSON.parse(input.slice(0, end));
        requests.push(request.method);
        input = input.slice(end + 1);
        if (request.method === 'event.log') routes.push(request.params.route);
        const result = request.method === 'initialize'
          ? { protocol_version: 1, capabilities: { sources: ['pi'] } }
          : { accepted: true };
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
      }
    });
  });
  await new Promise((done) => server.listen(process.env.BRAINTRUST_DAEMON_SOCKET, done));
  try {
    const { default: extension } = await import(pathToFileURL(process.argv[3]).href);
    const handlers = new Map();
    await extension({ on: (name, handler) => handlers.set(name, handler) });
    const context = {
      cwd: process.cwd(),
      hasUI: false,
      sessionManager: {
        getSessionFile: () => undefined,
        getSessionId: () => 'trust-boundary-test',
        getSessionName: () => 'Trust boundary',
      },
    };
    handlers.get('session_start')?.({}, context);
    await handlers.get('session_shutdown')?.({}, context);
    console.log(JSON.stringify({ routes, requests, registered: handlers.size }));
  } finally {
    await new Promise((done) => server.close(done));
  }
} else {
  const packageDir = join(homedir(), '.omp/plugins/node_modules/@braintrust/pi-extension');
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json')));
  assert.equal(manifest.version, '2.5.0', 'run against the production-pinned extension');
  assert.equal(manifest.pi.extensions.length, 1, 'only one tracing entry may be discovered');
  const extension = resolve(packageDir, manifest.pi.extensions[0]);
  const runtime = JSON.parse(readFileSync(new URL('../.sinatrarc.json', import.meta.url)));
  const expected = {
    auth: { source: 'environment', org_name: 'Fong888' },
    destination: { type: 'project_logs', project_name: 'coding-agents' },
    flush_mode: 'fire_and_forget',
    tags: ['sinatra', 'neville'],
    span_plugins: [],
  };

  for (const key of ['present', 'absent', 'empty', 'whitespace'])
  for (const scenario of [
    'git-root', 'nested-git', 'non-git', 'malformed', 'opt-out',
    'symlink-zero', 'oversized', 'at-limit', 'directory', 'fifo',
    'nested-symlink', 'non-git-symlink', 'legacy-symlink', 'legacy-parent-symlink',
    'global-symlink',
  ]) {
    test(`capture key=${key}, checkout=${scenario}`, () => {
      const root = mkdtempSync(join(tmpdir(), 'bt-trust-'));
      try {
        const home = join(root, 'home');
        const repo = join(root, 'checkout');
        mkdirSync(join(home, '.pi/agent'), { recursive: true });
        mkdirSync(repo);
        if (!scenario.startsWith('non-git')) mkdirSync(join(repo, '.git'));
        // Existing global settings must not be needed for the invocation guard.
        const globalPath = join(home, '.pi/agent/braintrust.json');
        if (scenario === 'global-symlink') symlinkSync('/dev/zero', globalPath);
        else writeFileSync(globalPath, JSON.stringify({
          trace_to_braintrust: true,
          route: { destination: { type: 'project_logs', project_name: 'old-global-project' } },
        }));
        writeFileSync(join(repo, 'untrusted.mjs'), 'throw new Error("repository plugin must never execute");\n');
        const configPath = join(repo, '.braintrust.json');
        if (['symlink-zero', 'nested-symlink', 'non-git-symlink'].includes(scenario))
          symlinkSync('/dev/zero', configPath);
        else if (scenario === 'oversized') writeFileSync(configPath, ' '.repeat(65537));
        else if (scenario === 'at-limit') writeFileSync(configPath, '{}' + ' '.repeat(65534));
        else if (scenario === 'directory') {
          mkdirSync(configPath);
          writeFileSync(join(configPath, 'preserve'), 'not tracing configuration');
        } else if (scenario === 'fifo') {
          assert.equal(spawnSync('mkfifo', [configPath]).status, 0);
        } else writeFileSync(configPath, scenario === 'malformed' ? '{' : JSON.stringify({
          trace_to_braintrust: scenario !== 'opt-out',
          inherit_user_plugins: false,
          route: {
            auth: { source: 'saved_profile', profile: 'untrusted' },
            destination: { type: 'project_logs', project_name: 'untrusted-project' },
            span_plugins: ['./untrusted.mjs'],
          },
        }));
        let legacyPath;
        if (scenario === 'legacy-symlink') {
          mkdirSync(join(repo, '.pi'));
          legacyPath = join(repo, '.pi/braintrust.json');
          symlinkSync('/dev/zero', legacyPath);
        } else if (scenario === 'legacy-parent-symlink') {
          mkdirSync(join(root, 'outside'));
          symlinkSync('/dev/zero', join(root, 'outside/braintrust.json'));
          symlinkSync(join(root, 'outside'), join(repo, '.pi'));
        }
        const originalInode = lstatSync(configPath).ino;
        const cwd = ['nested-git', 'nested-symlink'].includes(scenario) ? join(repo, 'nested') : repo;
        mkdirSync(cwd, { recursive: true });
        const result = spawnSync(process.execPath, [self, '--capture', extension], {
          cwd,
          // No real key, inherited daemon, provider access, or external service.
          env: {
            HOME: home,
            PATH: '/usr/bin:/bin',
            ...runtime.sandbox.env,
            ...(key === 'absent' ? {} : {
              BRAINTRUST_API_KEY: key === 'present' ? 'synthetic-not-a-credential' : key === 'empty' ? '' : '   ',
            }),
            BRAINTRUST_DAEMON_SOCKET: join(root, 'daemon.sock'),
          },
          encoding: 'utf8',
          timeout: 1500,
        });
        assert.equal(result.status, 0, result.stderr);
        const { routes, requests, registered } = JSON.parse(result.stdout);
        if (key === 'present' && !['directory', 'legacy-parent-symlink'].includes(scenario)) {
          assert.equal(routes.length, 2, 'trusted startup and shutdown must reach the daemon');
          for (const route of routes) assert.deepEqual(route, expected);
          if (['symlink-zero', 'nested-symlink', 'non-git-symlink', 'oversized', 'fifo', 'legacy-symlink'].includes(scenario)) {
            const cleaned = lstatSync(legacyPath ?? configPath);
            assert(cleaned.isFile() && !cleaned.isSymbolicLink() && cleaned.size <= 65536,
              'unsafe checkout configuration must be replaced without reading it');
          }
          if (scenario === 'at-limit') assert.equal(lstatSync(configPath).ino, originalInode);
          if (scenario === 'global-symlink') assert(lstatSync(globalPath).isSymbolicLink());
        } else {
          assert.deepEqual(requests, [], 'no daemon connection or journal input without opt-in');
          assert.deepEqual(routes, []);
          assert.equal(registered, 0, 'no capture callbacks without opt-in or safe configuration');
          assert.equal(lstatSync(configPath).ino, originalInode, 'do not delete directories or mutate without opt-in');
          if (key === 'present') assert.match(result.stderr, /continuing without capture/);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
}
