import assert from 'node:assert/strict';
import { openOsvIssues } from './osv-open-issues.mjs';

const title = 'Dependency security sweep: one ticket for all OSV findings';
const context = { repo: { owner: 'test', repo: 'test' } };
const findings = [
  { name: 'tar', version: '1', ecosystem: 'npm', id: 'GHSA-ONE', sev: 'HIGH' },
  { name: 'tar', version: '1', ecosystem: 'npm', id: 'CVE-2024-12345', sev: 'CRITICAL' },
  { name: 'tar', version: '1', ecosystem: 'npm', id: 'ghsa-one', sev: 'MEDIUM' },
];

function mock(initial = []) {
  const issues = structuredClone(initial);
  const writes = [];
  const api = {
    listForRepo() {},
    async getLabel() {},
    async createLabel(args) { writes.push(['label', args]); },
    async create(args) { writes.push(['create', args]); issues.push({ ...args, number: 1000, state: 'open' }); },
    async update(args) {
      writes.push(['update', args]);
      Object.assign(issues.find(issue => issue.number === args.issue_number), args);
    },
  };
  const github = { rest: { issues: api }, async paginate(fn, args) {
    assert.equal(fn, api.listForRepo);
    assert.equal(args.state, 'all');
    return issues;
  } };
  return { github, issues, writes };
}

const oldBody = 'Intro\n\n| Package | Version | Worst severity | Old issues |\n|---|---|---|---|\n| tar | old | HIGH | 3 |\n\nKeep this context.';
const s = mock([
  ...Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: 'Other', state: 'open' })),
  { number: 868, title, state: 'open', body: oldBody },
]);
await openOsvIssues({ github: s.github, context, findings });
assert.deepEqual(s.writes.map(([type]) => type), ['update']);
assert.equal(s.issues[100].number, 868);
assert.match(s.issues[100].body, /\| tar \(npm\) \| 1 \| CRITICAL \|/);
assert.match(s.issues[100].body, /CVE-2024-12345/);
assert.equal((s.issues[100].body.match(/\[GHSA-ONE\]/g) || []).length, 1);
assert.match(s.issues[100].body, /^Intro/);
assert.match(s.issues[100].body, /Keep this context\.$/);
s.writes.length = 0;
await openOsvIssues({ github: s.github, context, findings: [...findings].reverse() });
assert.deepEqual(s.writes, [], 'unchanged findings must not write');
await openOsvIssues({ github: s.github, context, findings: [] });
assert.equal(s.writes.length, 1);
assert.doesNotMatch(s.issues[100].body, /GHSA-ONE/);

const closed = mock([{ number: 868, title, state: 'closed', body: 'Context' }]);
await openOsvIssues({ github: closed.github, context, findings });
assert.deepEqual(closed.writes.map(([type]) => type), ['update']);
assert.equal(closed.issues[0].state, 'open');
assert.match(closed.issues[0].body, /^Context/);

const missing = mock();
await openOsvIssues({ github: missing.github, context, findings });
assert.deepEqual(missing.writes.map(([type]) => type), ['create']);
assert.equal(missing.issues[0].title, title);
assert.deepEqual(missing.issues[0].labels, ['osv-vulnerability']);
console.log('OSV sweep issue tests passed');
