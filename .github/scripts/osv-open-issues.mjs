const TITLE = 'Dependency security sweep: one ticket for all OSV findings';
const LABEL = 'osv-vulnerability';
const START = '<!-- osv-findings:start -->';
const END = '<!-- osv-findings:end -->';
const SEVERITY = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };

function findingsTable(findings) {
  const groups = new Map();
  for (const { name, version, ecosystem, id, sev } of findings) {
    const key = JSON.stringify([ecosystem, name, version]);
    if (!groups.has(key)) groups.set(key, { name, version, ecosystem, severity: sev, ids: new Map() });
    const group = groups.get(key);
    if ((SEVERITY[sev] ?? 99) < (SEVERITY[group.severity] ?? 99)) group.severity = sev;
    group.ids.set(id.toUpperCase(), id.toUpperCase());
  }
  const escape = value => String(value ?? '').replace(/\|/g, '&#124;').replace(/[\r\n]/g, ' ');
  const rows = [...groups.values()]
    .sort((a, b) => JSON.stringify([a.name, a.version, a.ecosystem]).localeCompare(JSON.stringify([b.name, b.version, b.ecosystem]), 'en'))
    .map(g => `| ${escape(g.name)} (${escape(g.ecosystem)}) | ${escape(g.version)} | ${escape(g.severity)} | ${[...g.ids.values()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(id => `[${escape(id)}](https://osv.dev/vulnerability/${encodeURIComponent(id)})`).join(', ')} |`);
  return [START, '| Package | Version | Worst severity | Advisory IDs |', '|---|---|---|---|', ...rows, END].join('\n');
}

function updateBody(body, table) {
  const start = body.indexOf(START);
  const end = body.indexOf(END, start + START.length);
  if (start !== -1 && end !== -1) return body.slice(0, start) + table + body.slice(end + END.length);
  // Adopt the existing issue's original dependency table without changing its surrounding context.
  const oldTable = /^\| Package \| Version \| Worst severity \| Old issues \|\r?\n\|[^\n]*\|(?:\r?\n\|[^\n]*\|)*/m;
  if (oldTable.test(body)) return body.replace(oldTable, () => table);
  return body ? `${body.trimEnd()}\n\n${table}` : table;
}

export async function openOsvIssues({ github, context, findings }) {
  const repo = context.repo;
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...repo, state: 'all', per_page: 100,
  });
  const matching = issues.filter(issue => !issue.pull_request && issue.title === TITLE);
  const existing = matching.find(issue => issue.state === 'open') ?? matching.find(issue => issue.state === 'closed');
  const table = findingsTable(findings);
  if (existing) {
    const body = updateBody(existing.body || '', table);
    const changes = {};
    if (body !== (existing.body || '')) changes.body = body;
    if (existing.state === 'closed') changes.state = 'open';
    if (Object.keys(changes).length) {
      await github.rest.issues.update({ ...repo, issue_number: existing.number, ...changes });
    }
    return;
  }

  try {
    await github.rest.issues.getLabel({ ...repo, name: LABEL });
  } catch (error) {
    if (error.status !== 404) throw error;
    await github.rest.issues.createLabel({ ...repo, name: LABEL, color: 'e11d48', description: 'Flagged by OSV-Scanner' });
  }
  await github.rest.issues.create({ ...repo, title: TITLE, body: table, labels: [LABEL] });
}
