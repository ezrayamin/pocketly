#!/usr/bin/env node
/**
 * Coverage table for CI's job summary (M5 Phase 3): `node scripts/coverage-summary.js <file>...`.
 * Reads Jest's coverage-summary.json (json-summary reporter) and JaCoCo XML reports, and prints a
 * Markdown table of line and branch coverage (also to $GITHUB_STEP_SUMMARY when set). For JaCoCo
 * it adds the domain/ row (NFR-TEST-01). It only reports: the thresholds are in jest.config.js
 * and shared/build.gradle.kts.
 */
const fs = require('node:fs');
const path = require('node:path');

const pct = (covered, total) => (total === 0 ? 'n/a' : `${((covered / total) * 100).toFixed(1)}% (${covered}/${total})`);
const rows = [];

/** The LINE and BRANCH counters directly inside `xml` (not inside nested elements). */
function counters(xml) {
  const own = xml.replace(/<(package|class|sourcefile|method)\b[\s\S]*?<\/\1>/g, '');
  const out = {};
  for (const m of own.matchAll(/<counter type="(LINE|BRANCH)" missed="(\d+)" covered="(\d+)"\/>/g)) {
    out[m[1]] = { covered: Number(m[3]), total: Number(m[2]) + Number(m[3]) };
  }
  return out;
}

for (const file of process.argv.slice(2)) {
  if (!fs.existsSync(file)) {
    rows.push([file, 'no report', '']);
    continue;
  }
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    const { total } = JSON.parse(text);
    const name = path.relative(process.cwd(), path.dirname(path.dirname(file))) || '.';
    rows.push([name, pct(total.lines.covered, total.lines.total), pct(total.branches.covered, total.branches.total)]);
  } else {
    const all = counters(text);
    rows.push(['shared (KMP, JaCoCo)', pct(all.LINE.covered, all.LINE.total), pct(all.BRANCH.covered, all.BRANCH.total)]);
    const domain = { LINE: { covered: 0, total: 0 }, BRANCH: { covered: 0, total: 0 } };
    for (const m of text.matchAll(/<package name="com\/pocketly\/shared\/domain[^"]*">([\s\S]*?)<\/package>/g)) {
      const c = counters(m[1]);
      for (const t of ['LINE', 'BRANCH']) {
        domain[t].covered += c[t]?.covered ?? 0;
        domain[t].total += c[t]?.total ?? 0;
      }
    }
    rows.push(['shared domain/', pct(domain.LINE.covered, domain.LINE.total), pct(domain.BRANCH.covered, domain.BRANCH.total)]);
  }
}

const table = ['| Module | Lines | Branches |', '|---|---:|---:|', ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Coverage\n\n${table}\n`);
