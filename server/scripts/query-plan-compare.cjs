#!/usr/bin/env node
/**
 * Compares two logs of `query-plan-log.cjs` (specs/tech/owner-read-views.md rule 9):
 *
 *   node scripts/query-plan-compare.cjs <master.jsonl> <branch.jsonl>
 *
 * In the branch log a `read_<table>` view is mapped back to `<table>`. Reports the statements whose text matches and whose plan
 * differs, and every plan line of a `read_` view that SQLite did not flatten (`CO-ROUTINE`, `MATERIALIZE`, or a scan of the view).
 * Exit code 1 when either is found.
 */
const fs = require('fs');

const normalise = (sql) => sql.replace(/\bread_(\w+)\b/g, '$1').replace(/\s+/g, ' ').trim();
// A flattened view shows the table where the table would show its alias: only the access path (index, constraints) is compared.
const normalisePlan = (plan) => (plan === null ? null : plan.replace(/\bread_(\w+)\b/g, '$1').replace(/\b(SCAN|SEARCH) \S+/g, '$1 _'));

function load(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function compare(masterEntries, branchEntries) {
  const master = new Map();
  for (const e of masterEntries) master.set(normalise(e.sql), normalisePlan(e.plan));
  const differing = [];
  const notFlattened = [];
  let matched = 0;
  let onlyInBranch = 0;
  for (const e of branchEntries) {
    for (const line of (e.plan || '').split('\n')) {
      if (/\bread_\w+/.test(line) && /CO-ROUTINE|MATERIALIZE|SCAN read_/.test(line)) notFlattened.push({ sql: e.sql, line });
    }
    const key = normalise(e.sql);
    if (!master.has(key)) { onlyInBranch += 1; continue; }
    matched += 1;
    const before = master.get(key);
    const after = normalisePlan(e.plan);
    if (before !== null && after !== null && before !== after) differing.push({ sql: e.sql, before, after });
  }
  return { matched, onlyInBranch, differing, notFlattened };
}

if (require.main === module) {
  const [masterFile, branchFile] = process.argv.slice(2);
  if (!masterFile || !branchFile) { console.error('usage: query-plan-compare.cjs <master.jsonl> <branch.jsonl>'); process.exit(2); }
  const r = compare(load(masterFile), load(branchFile));
  console.log(`${r.matched} statements matched by text, ${r.onlyInBranch} only in the branch log; ${r.differing.length} plan(s) differ, ${r.notFlattened.length} view line(s) not flattened.`);
  for (const d of r.differing) console.log(`\nPLAN DIFFERS\n${d.sql}\n--- master\n${d.before}\n--- branch\n${d.after}`);
  for (const n of r.notFlattened) console.log(`\nNOT FLATTENED: ${n.line}\n${n.sql}`);
  process.exit(r.differing.length || r.notFlattened.length ? 1 : 0);
}

module.exports = { normalise, normalisePlan, compare };
