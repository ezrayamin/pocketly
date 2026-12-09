#!/usr/bin/env node
/**
 * Dependency audit (root `yarn audit:deps`, CI's supply-chain job). Runs `yarn audit --json`
 * over dependencies and devDependencies, prints each advisory once, and fails on high or
 * critical ones.
 *
 * Why not `yarn audit --level high` alone: Yarn 1 exits with a bitmask of every severity it
 * found (1 info, 2 low, 4 moderate, 8 high, 16 critical) whatever `--level` says, so a single
 * moderate fails it; and a registry error exits 1, which looks like "info only". This reads the
 * summary instead, and fails if there is none.
 *
 *   node scripts/audit-deps.js            fail on high or critical (default)
 *   node scripts/audit-deps.js moderate   fail on moderate or worse
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');

const ORDER = ['info', 'low', 'moderate', 'high', 'critical'];
const failAt = process.argv[2] ?? 'high';
if (!ORDER.includes(failAt)) {
  console.error(`usage: audit-deps.js [${ORDER.join('|')}]`);
  process.exit(2);
}

const run = spawnSync('yarn', ['audit', '--json', '--groups', 'dependencies devDependencies'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
let summary;
const advisories = new Map();
for (const line of run.stdout.split('\n')) {
  if (!line.trim()) continue;
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  if (event.type === 'auditSummary') summary = event.data;
  if (event.type === 'auditAdvisory') {
    const a = event.data.advisory;
    const key = a.github_advisory_id ?? String(a.id);
    const paths = advisories.get(key)?.paths ?? new Set();
    paths.add(event.data.resolution.path);
    advisories.set(key, { ...a, key, paths });
  }
}
if (!summary) {
  console.error('yarn audit gave no summary (registry error?):');
  console.error(run.stderr || run.stdout);
  process.exit(1);
}

const lines = [...advisories.values()]
  .sort((x, y) => ORDER.indexOf(y.severity) - ORDER.indexOf(x.severity))
  .map((a) => `- ${a.severity} ${a.module_name} ${a.vulnerable_versions} (patched: ${a.patched_versions}) ${a.key}: ${a.title}\n  via ${[...a.paths][0]}${a.paths.size > 1 ? ` (+${a.paths.size - 1} more)` : ''}`);
const counts = ORDER.map((s) => `${summary.vulnerabilities[s] ?? 0} ${s}`).join(', ');
const report = [`yarn audit: ${summary.dependencies} packages, ${counts}.`, ...lines].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);

const failing = ORDER.slice(ORDER.indexOf(failAt)).reduce((n, s) => n + (summary.vulnerabilities[s] ?? 0), 0);
if (failing > 0) {
  console.error(`${failing} findings at ${failAt} or worse (yarn counts each dependency path).`);
  process.exit(1);
}
