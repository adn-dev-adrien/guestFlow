#!/usr/bin/env node
/**
 * Compares two logs of `query-plan-log.cjs` (specs/tech/owner-read-views.md rule 9):
 *
 *   node scripts/query-plan-compare.cjs <master.jsonl> <branch.jsonl>
 *
 * In the branch log a `read_<table>` view is mapped back to `<table>`, and every alias of a plan line to its table, so a swapped join
 * order is a difference. Reports the statements that read a view, whose text matches and whose plan differs (a statement that names
 * no view is not this change's: its plan moves with the database's statistics), every plan line of a `read_` view that SQLite did
 * not flatten (`CO-ROUTINE`, `MATERIALIZE`, or a scan of the view), and every statement that reads a view and has no master
 * counterpart or no plan on either side. Exit code 1 when any is found, or when no statement that reads a view was compared.
 * A text for which master recorded several plans is reported, not failed: the branch matches when it equals one of them.
 */
const fs = require('fs');

const NOT_AN_ALIAS = new Set(['WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL', 'ON', 'USING', 'GROUP', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'HAVING', 'WINDOW', 'SELECT', 'SET', 'VALUES', 'RETURNING', 'INDEXED', 'NOT', 'OUTER']);

const normalise = (sql) => sql.replace(/\bread_(\w+)\b/g, '$1').replace(/\s+/g, ' ').trim();

/** alias → table for the FROM / JOIN clauses of a statement (comma joins included); a table with no alias maps to itself. */
function aliasesOf(sql) {
  const aliases = new Map();
  for (const m of sql.matchAll(/\b(FROM|JOIN)\b/gi)) {
    let rest = sql.slice(m.index + m[0].length);
    for (;;) {
      const ref = rest.match(/^\s*(?:main\s*\.\s*)?["`[]?([A-Za-z_]\w*)["`\]]?(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/i);
      if (!ref) break;
      const table = ref[1].replace(/^read_/, '');
      const alias = ref[2] && !NOT_AN_ALIAS.has(ref[2].toUpperCase()) ? ref[2] : null;
      aliases.set(table, table);
      if (alias) aliases.set(alias, table);
      rest = rest.slice(ref[0].length - (ref[2] && !alias ? ref[2].length : 0));
      const comma = rest.match(/^\s*,/);
      if (m[1].toUpperCase() !== 'FROM' || !comma) break;
      rest = rest.slice(comma[0].length);
    }
  }
  return aliases;
}

// A flattened view shows the table where the table would show its alias: the table, then the access path, is what is compared.
function normalisePlan(plan, sql = '') {
  if (plan === null) return null;
  const aliases = aliasesOf(sql);
  return plan.replace(/\bread_(\w+)\b/g, '$1').replace(/\b(SCAN|SEARCH|BLOOM FILTER ON) (\S+)/g, (_, verb, name) => `${verb} ${aliases.get(name) || name}`);
}

function load(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function compare(masterEntries, branchEntries) {
  const master = new Map();
  for (const e of masterEntries) {
    const key = normalise(e.sql);
    if (!master.has(key)) master.set(key, new Set());
    master.get(key).add(normalisePlan(e.plan, e.sql));
  }
  const differing = [];
  const notFlattened = [];
  const unmatched = [];
  const ambiguousInMaster = [];
  let matched = 0;
  let onlyInBranch = 0;
  let rewritten = 0;
  for (const e of branchEntries) {
    const readsView = /\bread_\w+/.test(e.sql);
    for (const line of (e.plan || '').split('\n')) {
      if (/\bread_\w+/.test(line) && /CO-ROUTINE|MATERIALIZE|SCAN read_/.test(line)) notFlattened.push({ sql: e.sql, line });
    }
    const key = normalise(e.sql);
    if (!master.has(key)) {
      onlyInBranch += 1;
      if (readsView) unmatched.push({ sql: e.sql, reason: 'no statement of the same text in the master log' });
      continue;
    }
    matched += 1;
    if (!readsView) continue;
    const plans = [...master.get(key)];
    const after = normalisePlan(e.plan, e.sql);
    if (plans.length > 1 && !ambiguousInMaster.some((a) => a.sql === e.sql)) ambiguousInMaster.push({ sql: e.sql, plans });
    if (after === null || plans.includes(null)) { unmatched.push({ sql: e.sql, reason: 'a null plan on one side' }); continue; }
    rewritten += 1;
    if (!plans.includes(after)) differing.push({ sql: e.sql, before: plans.join('\n--- or\n'), after });
  }
  return { matched, rewritten, onlyInBranch, differing, notFlattened, unmatched, ambiguousInMaster };
}

/** True when the comparison proves nothing or found something. */
const failed = (r) => r.rewritten === 0 || r.differing.length > 0 || r.notFlattened.length > 0 || r.unmatched.length > 0;

if (require.main === module) {
  const [masterFile, branchFile] = process.argv.slice(2);
  if (!masterFile || !branchFile) { console.error('usage: query-plan-compare.cjs <master.jsonl> <branch.jsonl>'); process.exit(2); }
  const r = compare(load(masterFile), load(branchFile));
  console.log(`${r.matched} statements matched by text, ${r.rewritten} of them read a view and were compared, ${r.onlyInBranch} only in the branch log; ${r.differing.length} plan(s) differ, ${r.notFlattened.length} view line(s) not flattened, ${r.unmatched.length} view statement(s) not comparable.`);
  if (r.rewritten === 0) console.log('\nNOTHING COMPARED: no statement that reads a view has a plan on both sides.');
  for (const d of r.differing) console.log(`\nPLAN DIFFERS\n${d.sql}\n--- master\n${d.before}\n--- branch\n${d.after}`);
  for (const n of r.notFlattened) console.log(`\nNOT FLATTENED: ${n.line}\n${n.sql}`);
  for (const u of r.unmatched) console.log(`\nNOT COMPARABLE (${u.reason})\n${u.sql}`);
  for (const a of r.ambiguousInMaster) console.log(`\nMASTER RECORDED SEVERAL PLANS FOR\n${a.sql}`);
  process.exit(failed(r) ? 1 : 0);
}

module.exports = { normalise, normalisePlan, compare, failed };
