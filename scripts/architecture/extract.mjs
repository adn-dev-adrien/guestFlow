/**
 * Static extraction for the architecture site (specs/tech/architecture-docs-site.md rules 1, 2 and 13).
 *
 * Nothing here `require()`s application code (it would open the database): every fact is read from the
 * source text. The functions are pure and exported so the tests can feed them fixtures; only
 * `listAnalysedFiles` and `analyseRepo` touch the disk.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { laidFiles } from '../lib/pluginLockFiles.mjs';

/** Extensions analysed: JavaScript for the Node and React code, PHP for the WordPress plugin. */
const ANALYSED_EXT = /\.(?:js|jsx|mjs|cjs|php)$/;
/** Where analysed code lives (rule 2). */
const ANALYSED_ROOT = /^(?:server\/(?:src|scripts)\/|client\/src\/|control-plane\/(?:server\/(?:src|scripts)|client\/src)\/|integrations\/wordpress\/)/;
/** Tests, dependencies, build output and vendored code are never analysed. */
const EXCLUDED_SEGMENT = /(?:^|\/)(?:node_modules|dist|build|vendor|vendored|tests?|__tests__|__mocks__|fixtures|e2e)\//;
const EXCLUDED_FILE = /(?:\.(?:test|spec)\.[a-z]+$|\.config\.(?:js|mjs|cjs)$|(?:^|\/)setupTests\.js$|(?:^|\/)setupSlowScheduler\.js$)/;

/** True when a repo-relative path is one the site analyses. */
export function isAnalysed(file) {
  return ANALYSED_EXT.test(file) && ANALYSED_ROOT.test(file) && !EXCLUDED_SEGMENT.test(file) && !EXCLUDED_FILE.test(file);
}

/** The tracked files the site analyses (`git ls-files`, so untracked vendored or private folders never count). */
export function listAnalysedFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || '').trim()}`);
  return [...r.stdout.split('\0').filter(Boolean), ...laidFiles(root)].filter(isAnalysed).filter((f) => fs.existsSync(path.join(root, f))).sort();
}

/** Every tracked file (used to resolve the paths specs cite). */
export function listTrackedFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || '').trim()}`);
  return [...r.stdout.split('\0').filter(Boolean), ...laidFiles(root)].sort();
}

/* ------------------------------------------------------------------ source helpers */

/**
 * Removes comments while keeping strings (the SQL lives in strings). A tiny state machine: quotes end at a
 * newline (a JavaScript string cannot span lines unescaped), template literals do not.
 * @param {string} src
 * @param {{ php?: boolean }} [opts]  PHP also has `#` comments
 */
export function stripComments(src, opts = {}) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d !== '/' && d !== '*' && !opts.php && /(?:^|[(,=:[!&|?{};+\-*%<>~^])\s*$|\breturn\s*$/.test(out.slice(-12))) {
      // a regular-expression literal: copied whole, so a `//` inside it is not taken for a comment
      let j = i + 1;
      let cls = false;
      while (j < n && src[j] !== '\n' && (cls || src[j] !== '/')) { if (src[j] === '\\') j += 1; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; j += 1; }
      if (src[j] === '/') { out += src.slice(i, j + 1); i = j + 1; continue; }
    }
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i += 1; continue; }
    if (opts.php && c === '#' && d !== '[') { while (i < n && src[i] !== '\n') i += 1; continue; }
    if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i += 1; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += c;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === q) { out += q; i += 1; break; }
        if (src[i] === '\n' && q !== '`') break;
        out += src[i];
        i += 1;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Index of the bracket closing the one at `open` (strings skipped); -1 when unbalanced. */
export function matchBracket(src, open) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const stack = [pairs[src[open]]];
  let i = open + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      i += 1;
      while (i < src.length && src[i] !== c) { if (src[i] === '\\') i += 1; else if (src[i] === '\n' && c !== '`') break; i += 1; }
    } else if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i; }
    i += 1;
  }
  return -1;
}

/** Splits the body of a bracketed list at its depth-0 commas (strings skipped). */
export function splitTopLevel(body, sep = ',') {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') {
      i += 1;
      while (i < body.length && body[i] !== c) { if (body[i] === '\\') i += 1; else if (body[i] === '\n' && c !== '`') break; i += 1; }
    } else if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    else if (c === sep && depth === 0) { items.push(body.slice(start, i)); start = i + 1; }
  }
  items.push(body.slice(start));
  return items.map((s) => s.trim()).filter(Boolean);
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try', 'new', 'await', 'typeof', 'void', 'delete', 'throw', 'in', 'of', 'with', 'super', 'import', 'require']);

/** Keys of an object literal body: `a, b: x, c() {}, async d() {}, ...spread` → ['a','b','c','d']. */
export function objectKeys(body) {
  const keys = [];
  for (const item of splitTopLevel(body)) {
    if (item.startsWith('...')) continue;
    const m = item.match(/^(?:async\s+|get\s+|set\s+|\*\s*)?(?:['"`]([^'"`]+)['"`]|([A-Za-z_$][\w$]*))/);
    if (m) keys.push(m[1] || m[2]);
  }
  return keys.filter((k) => !KEYWORDS.has(k));
}

/* ------------------------------------------------------------------ JavaScript */

const IMPORT_RES = [
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bfrom\s+['"]([^'"]+)['"]/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** Raw module specifiers a JavaScript source loads (relative and bare). */
export function rawImports(code) {
  const out = new Set();
  for (const re of IMPORT_RES) for (const m of code.matchAll(re)) out.add(m[1]);
  return [...out];
}

/** Names exported by a CommonJS or ES module. `known` is false when the list could not be read statically. */
export function jsExports(code) {
  const names = new Set();
  let known = false;
  const add = (...xs) => xs.filter(Boolean).forEach((x) => names.add(x));

  // ESM
  for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) { add(m[1]); known = true; }
  for (const m of code.matchAll(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) { add(m[1]); known = true; }
  for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    known = true;
    for (const part of m[1].split(',')) { const mm = part.trim().match(/(?:^|\bas\s+)([A-Za-z_$][\w$]*)$/); if (mm) add(mm[1]); }
  }
  if (/^\s*export\s+default\b/m.test(code)) { add('default'); known = true; }

  // CommonJS
  for (const m of code.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) { add(m[1]); known = true; }
  for (const m of code.matchAll(/\bmodule\.exports\s*=\s*/g)) {
    known = true;
    const rest = code.slice(m.index + m[0].length);
    if (rest[0] === '{') {
      const end = matchBracket(rest, 0);
      if (end > 0) add(...objectKeys(rest.slice(1, end)));
      continue;
    }
    const fn = rest.match(/^(?:async\s+)?function\s*([A-Za-z_$][\w$]*)?/);
    if (fn) { add(fn[1] || 'default'); continue; }
    const cls = rest.match(/^class\s+([A-Za-z_$][\w$]*)/);
    if (cls) { add(cls[1]); continue; }
    const id = rest.match(/^([A-Za-z_$][\w$]*)\s*(?:;|\n|$)/);
    if (id) { const resolved = resolveIdentifierExports(code, id[1]); if (resolved.length) add(...resolved); else add(id[1]); }
  }
  return { names: [...names], known };
}

/** Exports of `module.exports = ident` when `ident` is an object literal, or the result of a factory. */
function resolveIdentifierExports(code, ident) {
  const decl = code.match(new RegExp(`\\b(?:const|let|var)\\s+${ident.replace(/\$/g, '\\$')}\\s*=\\s*`));
  if (decl) {
    const rest = code.slice(decl.index + decl[0].length);
    if (rest[0] === '{') {
      const end = matchBracket(rest, 0);
      if (end > 0) return objectKeys(rest.slice(1, end));
    }
  }
  // A factory: `const model = create(db)` — the object the factory returns at its own level is the export.
  const call = decl && code.slice(decl.index + decl[0].length).match(/^(?:await\s+)?([A-Za-z_$][\w$]*)\s*\(/);
  if (call) {
    const fn = code.match(new RegExp(`\\bfunction\\s*${call[1].replace(/\$/g, '\\$')}\\s*\\([^)]*\\)\\s*\\{|\\b(?:const|let|var)\\s+${call[1].replace(/\$/g, '\\$')}\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>\\s*\\{`));
    if (fn) {
      const open = fn.index + fn[0].length - 1;
      const end = matchBracket(code, open);
      if (end > 0) { const keys = topLevelReturnKeys(code.slice(open + 1, end)); if (keys.length) return keys; }
    }
  }
  let best = [];
  for (const m of code.matchAll(/\breturn\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const end = matchBracket(code, open);
    if (end < 0) continue;
    const keys = objectKeys(code.slice(open + 1, end));
    if (keys.length > best.length) best = keys;
  }
  return best;
}

/** Keys of the object literal a function body returns at its own nesting level (not inside inner functions). */
function topLevelReturnKeys(body) {
  let depth = 0;
  let found = [];
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') { i += 1; while (i < body.length && body[i] !== c) { if (body[i] === '\\') i += 1; else if (body[i] === '\n' && c !== '`') break; i += 1; } continue; }
    if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    else if (depth === 0 && body.startsWith('return', i) && /^return\s*\{/.test(body.slice(i, i + 12))) {
      const open = body.indexOf('{', i);
      const end = matchBracket(body, open);
      if (end > 0) { found = objectKeys(body.slice(open + 1, end)); i = end; }
    } else if (depth === 0 && body.startsWith('return', i)) {
      const id = body.slice(i).match(/^return\s+([A-Za-z_$][\w$]*)\s*;/);
      const lit = id && body.match(new RegExp(`\\b(?:const|let|var)\\s+${id[1].replace(/\$/g, '\\$')}\\s*=\\s*\\{`));
      if (lit) { const open = lit.index + lit[0].length - 1; const end = matchBracket(body, open); if (end > 0) found = objectKeys(body.slice(open + 1, end)); }
    }
  }
  return found;
}

/** Functions a JavaScript source declares (top level or not), by name. */
export function jsFunctions(code) {
  const names = new Set();
  for (const m of code.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>|\([^()]*(?:\([^()]*\)[^()]*)*\)\s*=>)/g)) names.add(m[1]);
  for (const m of code.matchAll(/^[ \t]+(?:async\s+|static\s+|get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)\n]*\)\s*\{/gm)) names.add(m[1]);
  for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*=>)/g)) names.add(m[1]);
  return [...names].filter((n) => !KEYWORDS.has(n));
}

const METHODS = 'get|post|put|patch|delete|all|use';

/**
 * Express routes declared in a file: `router.get('/x', …)`, `app.use('/api/x', …)` and the plugin SDK's
 * `ctx.route('get', '/api/x', …)`. Mounts (`app.use('/api/x', require('./routes/x'))`) are returned apart.
 */
export function jsRoutes(code) {
  const routes = [];
  for (const m of code.matchAll(new RegExp(`\\b([A-Za-z_$][\\w$]*)\\.(${METHODS})\\(\\s*(['"\`])(\\/[^'"\`]*)\\3`, 'g'))) {
    if (m[2] === 'use') continue;
    routes.push({ method: m[2].toUpperCase(), path: m[4] });
  }
  for (const m of code.matchAll(/\bctx\.route\(\s*['"](\w+)['"]\s*,\s*(['"`])(\/[^'"`]*)\2/g)) routes.push({ method: m[1].toUpperCase(), path: m[3] });
  return routes;
}

/** `app.use('/api/clients', require('./routes/clients'))` → { '/api/clients': './routes/clients' } (also through a variable). */
export function jsMounts(code) {
  const vars = {};
  for (const m of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) vars[m[1]] = m[2];
  const mounts = [];
  for (const m of code.matchAll(/\.use\(\s*(['"`])(\/[^'"`]*)\1\s*,([^;]*?)\)\s*;/g)) {
    const req = m[3].match(/require\(\s*['"](\.[^'"]+)['"]\s*\)/);
    if (req) { mounts.push({ prefix: m[2], target: req[1] }); continue; }
    for (const id of m[3].split(',').map((s) => s.trim()).reverse()) if (vars[id]) { mounts.push({ prefix: m[2], target: vars[id] }); break; }
  }
  return mounts;
}

const NOT_AN_ALIAS = new Set(['WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL', 'ON', 'USING', 'GROUP', 'ORDER', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'HAVING', 'WINDOW', 'SELECT', 'SET', 'VALUES', 'RETURNING', 'INDEXED', 'NOT', 'OUTER']);
const TABLE_REF = /^\s*(?:main\s*\.\s*)?["`[]?([A-Za-z_]\w*)["`\]]?(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/i;

/**
 * Every table a source reads: the name after `FROM` / `JOIN` and each further one of a comma join (`FROM a x, b y`), with or
 * without a `main.` prefix. `DELETE FROM t` is a write, not a read; `INSERT INTO t SELECT … FROM u` reads `u`.
 */
function tablesAfterFrom(code) {
  const names = [];
  for (const m of code.matchAll(/(?<!\bDELETE\s+)\b(FROM|JOIN)\b/gi)) {
    let rest = code.slice(m.index + m[0].length);
    for (;;) {
      const ref = rest.match(TABLE_REF);
      if (!ref) break;
      names.push(ref[1]);
      rest = rest.slice(ref[0].length);
      if (ref[2] && NOT_AN_ALIAS.has(ref[2].toUpperCase())) rest = ` ${ref[2]}${rest}`;
      const comma = rest.match(/^\s*,/);
      if (m[1].toUpperCase() !== 'FROM' || !comma) break;
      rest = rest.slice(comma[0].length);
    }
  }
  return names;
}

/** Table names a SQL-carrying source reads and writes (INSERT/UPDATE/DELETE/REPLACE), restricted to `known`. */
export function sqlTables(code, known) {
  const read = new Set();
  const write = new Set();
  const take = (set, name) => { if (known.has(name)) set.add(name); };
  for (const m of code.matchAll(/\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO|DELETE\s+FROM|UPDATE(?:\s+OR\s+\w+)?)\s+["`[]?([A-Za-z_]\w*)/gi)) take(write, m[1]);
  for (const name of tablesAfterFrom(code)) take(read, name);
  return { read: [...read].sort(), write: [...write].sort() };
}

/** Views a SQL-carrying source reads: `FROM read_x` / `JOIN read_x` (specs/tech/owner-read-views.md rule 11). */
export function viewsRead(code) {
  return [...new Set(tablesAfterFrom(code).filter((n) => /^read_\w+$/.test(n)))].sort();
}

/** Files that publish read views: an owner's `models/readViews.js`, or the persistence layer's `db/readViews.js`. */
export const isReadViewsFile = (file) => /^server\/src\/(?:domains\/[^/]+\/models|db)\/readViews\.js$/.test(file);

const VIEW_FORBIDDEN = /\b(?:WHERE|JOIN|GROUP|ORDER|LIMIT|OFFSET|DISTINCT|UNION|INTERSECT|EXCEPT|HAVING|WINDOW|OVER)\b|\b(?:COUNT|SUM|AVG|MIN|MAX|TOTAL|GROUP_CONCAT)\s*\(|\bSELECT\b[\s\S]*\bSELECT\b/i;

/**
 * A published view's SQL as rule 2 allows it: `SELECT <explicit columns> FROM <one table>`.
 * @returns {{table:string|null, columns:string[], problem:string}}  `problem` is '' when the form is allowed
 */
export function parseViewSql(sql) {
  const m = sql.trim().replace(/;$/, '').match(/^SELECT\s+([\s\S]+?)\s+FROM\s+["`[]?([A-Za-z_]\w*)["`\]]?\s*$/i);
  if (!m) {
    const word = sql.match(VIEW_FORBIDDEN);
    return { table: null, columns: [], problem: word ? `uses ${word[0].trim().split(/\s+/)[0].toUpperCase()}, which SQLite would not flatten` : 'is not `SELECT <columns> FROM <one table>`' };
  }
  const columns = splitTopLevel(m[1]).map((c) => c.replace(/^[\s\S]*\bAS\s+/i, '').replace(/^.*\./, '').replace(/["`[\]]/g, '').trim());
  if (splitTopLevel(m[1]).some((item) => /^(?:[\w"`[\]]+\s*\.\s*)?\*$/.test(item.trim()))) return { table: m[2], columns, problem: 'selects `*`; list the columns' };
  const forbidden = m[1].match(VIEW_FORBIDDEN) || sql.match(VIEW_FORBIDDEN);
  if (forbidden) return { table: m[2], columns, problem: `uses ${forbidden[0].trim().split(/\s+/)[0].toUpperCase()}, which SQLite would not flatten` };
  return { table: m[2], columns, problem: '' };
}

/** The `{ name, sql }` entries a read-views file publishes, read statically, with the table and columns each projects. */
export function publishedViews(code) {
  const out = [];
  for (const m of code.matchAll(/\bname\s*:\s*(['"`])(\w+)\1\s*,\s*sql\s*:\s*(['"`])([\s\S]*?)\3/g)) {
    out.push({ name: m[2], sql: m[4].replace(/\s+/g, ' ').trim(), ...parseViewSql(m[4]) });
  }
  return out;
}

/**
 * Number of SQL calls a source makes on a database handle: `.prepare(`, `.pragma(` and `.exec(` on something named like a
 * handle (`db`, `tx`, `getDb()`, `this.db`…; a bare `.exec(` is a RegExp's). Used by the boundaries check (rule 6 of
 * specs/tech/architecture-boundaries.md).
 */
export function sqlCalls(code) {
  const handle = /(?:\b(?:db|tx|database|conn|dbh)|[a-z](?:Db|DB|Tx|Database))\s*(?:\(\s*\))?\s*\.exec\s*\(/g;
  return (code.match(/\.(?:prepare|pragma)\s*\(/g) || []).length + (code.match(handle) || []).length;
}

/* ------------------------------------------------------------------ schema */

/**
 * Tables declared by `CREATE TABLE` and extended by `ALTER TABLE … ADD COLUMN` in one source.
 * @returns {Array<{name:string, columns:Array<{name:string,type:string,pk:boolean,fk:{table:string,column:string}|null}>}>}
 */
export function parseSchema(sql) {
  const tables = new Map();
  const ensure = (name) => { if (!tables.has(name)) tables.set(name, { name, columns: [] }); return tables.get(name); };
  const addColumn = (t, def) => {
    const m = def.match(/^["`[]?([A-Za-z_]\w*)["`\]]?\s*([A-Za-z]*)/);
    if (!m || /^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT|KEY|INDEX)$/i.test(m[1])) return;
    if (t.columns.some((c) => c.name === m[1])) return;
    const ref = def.match(/\bREFERENCES\s+["`]?(\w+)["`]?\s*(?:\(\s*["`]?(\w+)["`]?\s*\))?/i);
    t.columns.push({ name: m[1], type: (m[2] || '').toUpperCase(), pk: /\bPRIMARY\s+KEY\b/i.test(def), fk: ref ? { table: ref[1], column: ref[2] || 'id' } : null });
  };
  for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_]\w*)["`\]]?\s*\(/gi)) {
    const open = m.index + m[0].length - 1;
    const end = matchBracket(sql, open);
    if (end < 0) continue;
    const t = ensure(m[1]);
    for (const item of splitTopLevel(sql.slice(open + 1, end))) {
      const pk = item.match(/^PRIMARY\s+KEY\s*\(([^)]*)\)/i);
      if (pk) { for (const c of pk[1].split(',')) { const col = t.columns.find((x) => x.name === c.trim().replace(/["`]/g, '')); if (col) col.pk = true; } continue; }
      const fk = item.match(/^(?:CONSTRAINT\s+\w+\s+)?FOREIGN\s+KEY\s*\(\s*["`]?(\w+)["`]?\s*\)\s*REFERENCES\s+["`]?(\w+)["`]?\s*(?:\(\s*["`]?(\w+)["`]?\s*\))?/i);
      if (fk) { const col = t.columns.find((x) => x.name === fk[1]); if (col) col.fk = { table: fk[2], column: fk[3] || 'id' }; continue; }
      addColumn(t, item);
    }
  }
  for (const m of sql.matchAll(/ALTER\s+TABLE\s+["`[]?([A-Za-z_]\w*)["`\]]?\s+ADD\s+(?:COLUMN\s+)?([^;\n]+)/gi)) {
    if (tables.has(m[1])) addColumn(tables.get(m[1]), m[2].trim());
  }
  return [...tables.values()];
}

/* ------------------------------------------------------------------ PHP */

/**
 * Classes, interfaces and traits of a PHP source, with their methods and the classes they extend or implement.
 * @returns {Array<{name:string, kind:string, extends:string|null, implements:string[], methods:Array<{name:string, visibility:string, static:boolean}>}>}
 */
export function phpClasses(code) {
  const decls = [...code.matchAll(/\b(?:(?:abstract|final)\s+)?(class|interface|trait)\s+([A-Za-z_]\w*)(?:\s+extends\s+([\\\w]+))?(?:\s+implements\s+([\\\w,\s]+?))?\s*\{/g)];
  return decls.map((m, i) => {
    const bodyStart = m.index + m[0].length;
    const end = i + 1 < decls.length ? decls[i + 1].index : code.length;
    const body = code.slice(bodyStart, end);
    const methods = [...body.matchAll(/(?:\b(public|protected|private)\s+)?(static\s+)?function\s+&?([A-Za-z_]\w*)\s*\(/g)]
      .map((mm) => ({ name: mm[3], visibility: mm[1] || 'public', static: Boolean(mm[2]) }));
    return { name: m[2], kind: m[1], extends: m[3] ? m[3].split('\\').pop() : null, implements: (m[4] || '').split(',').map((s) => s.trim().split('\\').pop()).filter(Boolean), methods };
  });
}

/** Class names a PHP source uses: `new X`, `X::`, `extends X`. */
export function phpClassUses(code) {
  const out = new Set();
  for (const m of code.matchAll(/\bnew\s+\\?([A-Z]\w*)/g)) out.add(m[1]);
  for (const m of code.matchAll(/\b\\?([A-Z]\w*)::/g)) out.add(m[1]);
  return [...out];
}

/** Files a PHP source includes (`require_once __DIR__ . '/includes/x.php'`). */
export function phpIncludes(code) {
  const out = new Set();
  for (const m of code.matchAll(/\b(?:require|include)(?:_once)?\b[^;]*?['"]([^'"]+\.php)['"]/g)) out.add(m[1]);
  return [...out];
}

/* ------------------------------------------------------------------ one file */

/**
 * Everything the site knows about one file.
 * @param {string} file  repo-relative path
 * @param {string} src
 * @param {Set<string>} [tables]  table names to look for in SQL
 */
/** Names a file calls (`name(`, `.name(`, `->name(`), reads as a property (`.name`) or imports (`{ a, b: c } = require(…)`, `import { a } from …`): what it « references ». */
function references(code) {
  const names = new Set();
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) names.add(m[1]);
  for (const m of code.matchAll(/(?:\b(?:const|let|var)\s*|\bimport\s*(?:\w+\s*,\s*)?)\{([^}]*)\}\s*(?:=\s*require|from)\b/g)) {
    for (const part of m[1].split(',')) { const n = part.split(/\s*(?::|\bas\b)\s*/)[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n); }
  }
  for (const m of code.matchAll(/\.([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return [...names].sort();
}

export function analyseSource(file, src, tables = new Set()) {
  const php = file.endsWith('.php');
  const code = stripComments(src, { php });
  const out = {
    path: file,
    lines: src.length ? src.split('\n').length - (src.endsWith('\n') ? 1 : 0) : 0,
    lang: php ? 'php' : 'js',
    exports: [],
    exportsKnown: false,
    functions: [],
    imports: [],
    routes: [],
    mounts: [],
    tables: { read: [], write: [] },
    views: { read: [], published: [] },
    sql: 0,
    classes: [],
    classUses: [],
    refs: [],
  };
  out.refs = references(code);
  if (php) {
    out.classes = phpClasses(code);
    out.classUses = phpClassUses(code);
    out.imports = phpIncludes(code);
    const plain = [...code.matchAll(/(?:^|\s)function\s+&?([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]);
    out.functions = [...new Set([...out.classes.flatMap((c) => c.methods.map((m) => m.name)), ...plain])];
    out.exports = out.classes.map((c) => c.name);
    out.exportsKnown = true;
    return out;
  }
  const ex = jsExports(code);
  out.exports = ex.names;
  out.exportsKnown = ex.known;
  out.functions = jsFunctions(code);
  out.imports = rawImports(code);
  const server = /^(?:server|control-plane\/server)\//.test(file);
  if (server) {
    out.routes = jsRoutes(code);
    out.mounts = jsMounts(code);
    out.tables = sqlTables(code, tables);
    out.views = { read: viewsRead(code), published: isReadViewsFile(file) ? publishedViews(code) : [] };
    out.sql = sqlCalls(code);
  }
  return out;
}

/** Resolves a relative specifier against the set of known files; null when it points outside the analysed set. */
export function resolveImport(fromFile, spec, fileSet) {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const candidates = [base, `${base}.js`, `${base}.jsx`, `${base}.mjs`, `${base}.cjs`, `${base}.php`, `${base}/index.js`, `${base}/index.jsx`, `${base}/index.mjs`];
  return candidates.find((c) => fileSet.has(c)) || null;
}

/**
 * Analyses every file. Two passes: the schema first (the table names the SQL scan looks for), then the files.
 * @param {string} root
 * @param {string[]} files
 */
export function analyseRepo(root, allFiles) {
  const files = allFiles.filter((f) => {
    if (fs.existsSync(path.join(root, f))) return true;
    console.warn(`! ${f} is tracked by git but missing on disk (deleted, not yet committed): skipped.`);
    return false;
  });
  const sources = new Map();
  const read = (f) => { if (!sources.has(f)) sources.set(f, fs.readFileSync(path.join(root, f), 'utf8')); return sources.get(f); };

  const schemaFiles = ['server/src/schema.sql', 'control-plane/server/src/schema.sql'].filter((f) => fs.existsSync(path.join(root, f)));
  const tableMap = new Map();
  const noteTables = (origin, defs, scope) => {
    for (const t of defs) {
      const key = `${scope}:${t.name}`;
      if (!tableMap.has(key)) tableMap.set(key, { name: t.name, scope, columns: [], definedIn: origin });
      const entry = tableMap.get(key);
      for (const c of t.columns) if (!entry.columns.some((x) => x.name === c.name)) entry.columns.push(c);
    }
  };
  const scopeOf = (f) => (f.startsWith('control-plane/') ? 'control-plane' : 'core');
  for (const f of schemaFiles) noteTables(f, parseSchema(fs.readFileSync(path.join(root, f), 'utf8')), scopeOf(f));
  for (const f of files) {
    if (f.endsWith('.php') || !/^(?:server|control-plane\/server)\//.test(f)) continue;
    const text = read(f);
    if (/CREATE\s+TABLE|ALTER\s+TABLE/i.test(text)) noteTables(f, parseSchema(stripComments(text)), scopeOf(f));
  }
  const coreNames = new Set([...tableMap.values()].filter((t) => t.scope === 'core').map((t) => t.name));
  const cpNames = new Set([...tableMap.values()].filter((t) => t.scope === 'control-plane').map((t) => t.name));

  const fileSet = new Set(files);
  const byClass = new Map();
  const analysed = {};
  for (const f of files) {
    const names = f.startsWith('control-plane/') ? cpNames : coreNames;
    analysed[f] = analyseSource(f, read(f), names);
    for (const c of analysed[f].classes) byClass.set(c.name, f);
  }
  const mountPrefix = new Map();
  for (const f of files) {
    const a = analysed[f];
    a.resolved = [];
    for (const spec of a.imports) {
      let target = resolveImport(f, spec, fileSet);
      if (!target && f.endsWith('.php')) {
        const clean = spec.replace(/^\/+/, '');
        target = [path.posix.join(path.posix.dirname(f), clean), ...[...fileSet].filter((x) => x.endsWith(`/${clean}`) && x.startsWith(f.split('/').slice(0, 3).join('/')))].find((c) => fileSet.has(c)) || null;
      }
      if (target && target !== f) a.resolved.push(target);
    }
    if (f.endsWith('.php')) for (const cls of a.classUses) { const t = byClass.get(cls); if (t && t !== f) a.resolved.push(t); }
    a.resolved = [...new Set(a.resolved)].sort();
    for (const mnt of a.mounts) { const t = resolveImport(f, mnt.target, fileSet); if (t) mountPrefix.set(t, mnt.prefix); }
  }
  for (const [f, prefix] of mountPrefix) analysed[f].mountedAt = prefix;
  const importedBy = {};
  for (const f of files) for (const t of analysed[f].resolved) (importedBy[t] ||= []).push(f);
  for (const f of files) analysed[f].importedBy = (importedBy[f] || []).sort();

  const tables = [...tableMap.values()].map((t) => ({ ...t, columns: t.columns }));
  return { files: analysed, tables };
}
