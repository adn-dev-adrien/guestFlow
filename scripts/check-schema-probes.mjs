#!/usr/bin/env node
/**
 * Schema probes leave production code and stay out (specs/tech/tests-on-the-full-schema.md rules 10, 13, 14).
 *
 *   node scripts/check-schema-probes.mjs --base origin/master      # the diff gate (prepush, ci lite): exit 1 when the branch ADDS
 *                                                                  #   (a) a probe statement in server/src outside the allow-list, or
 *                                                                  #   (b) a CREATE TABLE of a table schema.sql creates in a test file
 *                                                                  #       without `// legacy schema: <why>` on the line or just above
 *   node scripts/check-schema-probes.mjs --report [--json]         # the plan of a lot: per probe file, the tables and columns it probes
 *                                                                  #   (names found on its probe lines) and the test files that still
 *                                                                  #   hand-build that table without the column; « deletable » = none left
 *
 * Diff-based like check-test-dates: what exists is not refused, so no baseline is seeded; a line the base version of the same file already
 * holds (as many times as it holds it) is not an added line, so a moved or reformatted line passes.
 *
 * A probe is `PRAGMA table_info`, `pragma_table_info`, `table_xinfo`, `index_list` or a `sqlite_master` lookup. The allow-list (rule 14) is
 * the probes that answer a real runtime question; each entry says why.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PROBE_RE = /\bPRAGMA\s+(?:table_x?info|index_list)\b|\bpragma_(?:table_x?info|index_list)\b|\bsqlite_master\b|\.pragma\(\s*['"`](?:table_x?info|index_list)\b/i;
const CREATE_RE = /\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/i;
const LEGACY = 'legacy schema:';

/** Rule 14: the probes that stay, each with its reason. A plugin's `migrations.js` is matched by `PLUGIN_MIGRATIONS`. */
export const ALLOW_LIST = [
  { test: (f) => f.startsWith('server/src/db/'), why: 'bootstrap, schema floor, release floor, read views, hygiene: they run before any model' },
  { test: (f) => f.startsWith('server/src/migrations/'), why: 'boot migrations look at what the database holds' },
  { test: (f) => /^server\/src\/plugins\/[^/]+\/migrations\.js$/.test(f), why: 'plugin migrations' },
  { test: (f) => f === 'server/src/plugins/hostSupport/pluginsSchema.js', why: 'the plugins\' schema host' },
  { test: (f) => f === 'server/src/plugins/sdk/citedIdCounterFloor.js', why: 'counters over whatever plugin tables exist' },
  { test: (f) => f === 'server/src/plugins/sdk/mailIntake.js', why: 'the mail-intake plugins\' shared migration, moved out of their migrations.js' },
  { test: (f) => f === 'server/src/domains/catalogue/models/optionCategoriesMigration.js', why: 'boot migration still living in its domain' },
  { test: (f) => f === 'server/src/domains/calendar/models/icalPlaceholderClientsMigration.js', why: 'boot migration still living in its domain' },
];

export const isTestPath = (f) => /(^|\/)(tests|__tests__)\//.test(f) || /\.test\.[cm]?js$/.test(f);
const isServerSource = (f) => f.startsWith('server/src/') && /\.[cm]?js$/.test(f);
export const isProductionFile = (f) => isServerSource(f) && !isTestPath(f);
export const isAllowListed = (f) => ALLOW_LIST.some((a) => a.test(f));

const tablesIn = (sql) => [...sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/gi)].map((m) => m[1]);

/** Core tables (schema.sql) and, per plugin id, the tables its `migrations.js` creates. */
export function readTables(root = ROOT) {
  const core = new Set(tablesIn(fs.readFileSync(path.join(root, 'server/src/schema.sql'), 'utf8')));
  const owner = new Map();
  const pluginsDir = path.join(root, 'server/src/plugins');
  for (const id of fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : []) {
    const file = path.join(pluginsDir, id, 'migrations.js');
    if (fs.existsSync(file)) for (const t of tablesIn(fs.readFileSync(file, 'utf8'))) if (!core.has(t)) owner.set(t, id);
  }
  return { core, owner };
}

/** The table names written as literals on a probe line (`table_info(x)`, `name = 'x'`, `'x'`). */
export function literalTables(text, known) {
  const names = new Set();
  for (const m of text.matchAll(/(?:table_x?info|index_list)\(\s*['"`]?(\w+)/gi)) names.add(m[1]);
  for (const m of text.matchAll(/\bname\s*=\s*['"`](\w+)['"`]/g)) names.add(m[1]);
  for (const m of text.matchAll(/['"`](\w+)['"`]/g)) if (known.has(m[1])) names.add(m[1]);
  return [...names];
}

/**
 * Rule 13 on one added line → the violation text, or null.
 * `prev` = the (up to) two lines above it in the new file; `tables` = `readTables()`.
 */
export function judgeAddedLine({ file, text, prev = [] }, tables) {
  const code = text.trim();
  if (!code) return null;
  if (isProductionFile(file) && PROBE_RE.test(code) && !/^(\/\/|\*|\/\*)/.test(code) && !isAllowListed(file)) {
    const named = literalTables(code, new Set([...tables.core, ...tables.owner.keys()]));
    const owners = named.map((t) => tables.owner.get(t));
    const pluginOfFile = (/^server\/src\/plugins\/([^/]+)\//.exec(file) || [])[1];
    const runtime = named.length > 0 && named.every((t, i) => !tables.core.has(t) && owners[i] && owners[i] !== pluginOfFile);
    if (!runtime) return `a schema probe outside the allow-list: \`${code.slice(0, 110)}\` — the real schema is there (specs/tech/tests-on-the-full-schema.md rule 13)`;
  }
  if (isTestPath(file) && isServerSource(file)) {
    const m = CREATE_RE.exec(code);
    if (m && tables.core.has(m[1]) && !/^(\/\/|\*)/.test(code) && ![text, ...prev].some((l) => l.includes(LEGACY))) {
      return `a hand-built \`${m[1]}\` table in a test: use testDb() (server/src/tests/testDb.js), or write \`// ${LEGACY} <why>\` above it`;
    }
  }
  return null;
}

/** Of the `added` lines, keeps those the head file holds more often than the base file: a moved or reindented line is not new. */
export function dropKnownLines(added, baseText, headText) {
  const count = (text) => { const m = new Map(); for (const l of text.split('\n')) m.set(l.trim(), (m.get(l.trim()) || 0) + 1); return m; };
  const base = count(baseText || '');
  const head = count(headText || '');
  const excess = new Map();
  return [...added].reverse().filter((a) => {
    const key = a.text.trim();
    if (!excess.has(key)) excess.set(key, Math.max(0, (head.get(key) || 0) - (base.get(key) || 0)));
    const left = excess.get(key);
    excess.set(key, left - 1);
    return left > 0;
  }).reverse();
}

const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });

/** `git diff -U0 base...head` → [{ file, oldFile, added: [{ line, text }] }] for the .js files under server/src. */
export function parseDiff(diff) {
  const files = [];
  let cur = null;
  let line = 0;
  let inHunk = false; // there, a removed `-- comment` reads `--- comment`
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { cur = null; inHunk = false; continue; }
    if (!inHunk && raw.startsWith('--- ')) { cur = { oldFile: raw.slice(4).replace(/^a\//, ''), file: null, added: [] }; continue; }
    if (!inHunk && raw.startsWith('+++ ') && cur) {
      cur.file = raw.slice(4).replace(/^b\//, '');
      if (cur.file !== '/dev/null') files.push(cur);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) { line = Number(hunk[1]); inHunk = true; continue; }
    if (cur && inHunk && raw.startsWith('+')) { cur.added.push({ line, text: raw.slice(1) }); line += 1; }
  }
  return files;
}

export function gate({ base, head = 'HEAD', root = ROOT, show = (ref, f) => { try { return git(['show', `${ref}:${f}`], root); } catch { return ''; } } }) {
  const tables = readTables(root);
  const diff = git(['diff', '-U0', '-M', '--no-color', '--diff-filter=AMR', `${base}...${head}`, '--', 'server/src'], root);
  const violations = [];
  for (const f of parseDiff(diff)) {
    if (!isServerSource(f.file)) continue;
    const baseText = f.oldFile === '/dev/null' ? '' : show(base, f.oldFile);
    const content = fs.existsSync(path.join(root, f.file)) ? fs.readFileSync(path.join(root, f.file), 'utf8').split('\n') : [];
    for (const a of dropKnownLines(f.added, baseText, content.join('\n'))) {
      const msg = judgeAddedLine({ file: f.file, text: a.text, prev: [content[a.line - 2] || '', content[a.line - 3] || ''] }, tables);
      if (msg) violations.push(`${f.file}:${a.line}  ${msg}`);
    }
  }
  return violations;
}

// ---- --report ----------------------------------------------------------------------------------------------------

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.[cm]?js$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Column names of a CREATE TABLE body (top-level items that are not constraints). */
export function columnsOfCreate(body) {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ',' && depth === 0) { items.push(body.slice(start, i)); start = i + 1; }
  }
  items.push(body.slice(start));
  return items.map((s) => /^\s*["`[]?(\w+)/.exec(s)).filter(Boolean).map((m) => m[1]).filter((n) => !/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)$/i.test(n));
}

/** → Map table → [{ file, columns:Set, legacy }] for every test file that hand-builds a core table. */
export function handBuiltTables(root, core, files = walk(path.join(root, 'server/src'))) {
  const built = new Map();
  for (const abs of files) {
    const file = path.relative(root, abs);
    if (!isTestPath(file)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    if (!/CREATE\s+(?:TEMP\w*\s+)?TABLE/i.test(text)) continue;
    const perTable = new Map();
    for (const m of text.matchAll(/CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)["`\]]?\s*\(/gi)) {
      if (!core.has(m[1])) continue;
      let depth = 1;
      let i = m.index + m[0].length;
      const from = i;
      while (i < text.length && depth > 0) { if (text[i] === '(') depth += 1; else if (text[i] === ')') depth -= 1; i += 1; }
      const cols = perTable.get(m[1]) || new Set();
      for (const c of columnsOfCreate(text.slice(from, i - 1))) cols.add(c);
      perTable.set(m[1], cols);
    }
    for (const m of text.matchAll(/ALTER\s+TABLE\s+["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?["`]?(\w+)/gi)) perTable.get(m[1])?.add(m[2]);
    const legacy = text.includes(LEGACY);
    for (const [t, columns] of perTable) built.set(t, [...(built.get(t) || []), { file, columns, legacy }]);
  }
  return built;
}

export function report(root = ROOT) {
  const { core, owner } = readTables(root);
  const known = new Set([...core, ...owner.keys()]);
  const realColumns = new Map();
  const schema = fs.readFileSync(path.join(root, 'server/src/schema.sql'), 'utf8');
  for (const m of schema.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)["`\]]?\s*\(/gi)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const from = i;
    while (i < schema.length && depth > 0) { if (schema[i] === '(') depth += 1; else if (schema[i] === ')') depth -= 1; i += 1; }
    realColumns.set(m[1], new Set(columnsOfCreate(schema.slice(from, i - 1))));
  }
  const built = handBuiltTables(root, core);
  const files = [];
  for (const abs of walk(path.join(root, 'server/src'))) {
    const file = path.relative(root, abs);
    if (!isProductionFile(file) || isAllowListed(file)) continue;
    const lines = fs.readFileSync(abs, 'utf8').split('\n');
    const probeLines = lines.filter((l) => PROBE_RE.test(l) && !/^\s*(\/\/|\*)/.test(l));
    if (!probeLines.length) continue;
    // Helper calls (`hasReservationColumn('x')`, `columnsOf('t')`) belong to the probe too: names are read from them as well.
    const sites = lines.filter((l) => PROBE_RE.test(l) || /\b(?:has\w*(?:Column|Table)\w*|columnsOf|tableColumns|pragmaTableInfo)\s*\(/.test(l));
    const tables = new Set();
    for (const l of sites) for (const t of literalTables(l, known)) if (core.has(t)) tables.add(t);
    const columns = new Map();
    for (const l of sites) for (const m of l.matchAll(/['"`](\w+)['"`]/g)) for (const t of tables) if (realColumns.get(t)?.has(m[1])) columns.set(`${t}.${m[1]}`, { table: t, column: m[1] });
    const blockers = new Map();
    for (const { table, column } of columns.values()) {
      const lacking = (built.get(table) || []).filter((b) => !b.columns.has(column)).map((b) => b.file);
      blockers.set(`${table}.${column}`, lacking);
    }
    const tableBlockers = new Set([...tables].flatMap((t) => (built.get(t) || []).map((b) => b.file)));
    files.push({
      file, probes: probeLines.length, tables: [...tables], dynamic: tables.size === 0,
      columns: [...blockers].map(([name, lacking]) => ({ name, lacking })),
      handBuilding: [...tableBlockers],
      // A table-level probe (no column named) is only deletable when no test hand-builds the table; a test that never creates it at all is
      // invisible here, so the full server suite stays the proof (rule 10).
      deletable: tables.size > 0 && (columns.size ? [...blockers.values()].every((l) => l.length === 0) : tableBlockers.size === 0),
    });
  }
  const perTable = {};
  for (const [t, list] of built) perTable[t] = { files: list.map((b) => b.file), legacy: list.filter((b) => b.legacy).map((b) => b.file) };
  return { files, perTable };
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1]; };
  if (argv.includes('--report')) {
    const r = report();
    if (argv.includes('--json')) { process.stdout.write(`${JSON.stringify(r, null, 1)}\n`); return 0; }
    console.log('table                          hand-built in (test files)  probe files naming it');
    const byTable = {};
    for (const f of r.files) for (const t of f.tables) (byTable[t] ||= []).push(f.file);
    for (const t of [...new Set([...Object.keys(r.perTable), ...Object.keys(byTable)])].sort()) {
      console.log(`${t.padEnd(30)} ${String(r.perTable[t]?.files.length || 0).padStart(5)}                       ${(byTable[t] || []).length}`);
    }
    console.log('\nprobe file                                                                       probes  deletable  blocked by (columns -> test files lacking them)');
    for (const f of r.files) {
      const blocked = f.columns.length ? f.columns.filter((c) => c.lacking.length).map((c) => `${c.name}:${c.lacking.length}`).join(' ') : `table-level, hand-built in ${f.handBuilding.length} file(s)`;
      console.log(`${f.file.padEnd(80)} ${String(f.probes).padStart(5)}  ${(f.dynamic ? 'dynamic' : f.deletable ? 'yes' : 'no').padEnd(9)}  ${blocked}`);
    }
    return 0;
  }
  const base = opt('--base');
  if (!base) { console.error('usage: check-schema-probes.mjs --base <ref> | --report [--json]'); return 2; }
  try { git(['rev-parse', '--verify', base]); } catch { console.error(`check-schema-probes: ${base} does not resolve`); return 2; }
  const violations = gate({ base, head: opt('--head') || 'HEAD' });
  if (!violations.length) { console.log('check-schema-probes: no probe and no hand-built core table added.'); return 0; }
  console.error(`check-schema-probes: ${violations.length} added line(s) bring back what specs/tech/tests-on-the-full-schema.md removes:`);
  for (const v of violations) console.error(`  ${v}`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
