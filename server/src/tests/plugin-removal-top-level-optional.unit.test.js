// specs/plugins/plugin-removal-resilience.md rule 27 (loop r2 RR2-11, 2026-11-28) — a binding taken from `optionalPlugin(...)` is `undefined` once its plugin
// is removed: a statement at the top level of a test file that calls it or reads a member of it without a guard (`&&`, `?`, `||`, `if`) throws while the file loads,
// so the whole file is red in that plugin's removal cell instead of its tests being skipped.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SERVER_SRC = path.resolve(__dirname, '..');

function filesIn(dir, out = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') filesIn(full, out); } else if (entry.name.endsWith('.js')) out.push(full);
  });
  return out;
}

// The statements that start at column 0 (their continuation lines are indented or closing brackets). A function or a test body is deferred: not a top-level run.
function topLevelStatements(source) {
  const statements = [];
  source.split('\n').forEach((line) => {
    if (/^[\w$`'"[({!]/.test(line) && !/^(\)|\]|\}|else|catch|finally)/.test(line)) statements.push(line);
    else if (statements.length && line !== '') statements[statements.length - 1] += `\n${line}`;
  });
  const deferred = /^(async\s+)?function\b|^(test|describe|it|before|after|beforeEach|afterEach)\b|^module\.exports|^(const|let)\s+[\w$]+\s*=\s*(async\s*)?(\(.*?\)|[\w$]+)\s*=>/;
  // A loop that declares tests runs only its header at load time; its tests are deferred.
  const declaresTests = (statement) => /^(for\b|.*\.forEach\()/.test(statement) && /^\s+(test|it|describe)\(/m.test(statement);
  return statements.filter((statement) => !deferred.test(statement)).map((statement) => (declaresTests(statement) ? statement.split('\n')[0] : statement));
}

const namesIn = (pattern) => (pattern.startsWith('{') ? pattern.slice(1, -1).split(',').map((part) => part.split(':').pop().trim()).filter(Boolean) : [pattern]);

// Follows the names a binding hands on (`const { db } = J;`, `const db = J.db;`): they are as undefined as the binding itself.
function optionalBindings(source) {
  const names = new Set();
  [...source.matchAll(/(?:const|let)\s+(\{[^}]*\}|[\w$]+)\s*=\s*optionalPlugin\(/g)].forEach((m) => namesIn(m[1]).forEach((name) => names.add(name)));
  for (let grown = true; grown;) {
    grown = false;
    [...source.matchAll(/(?:const|let)\s+(\{[^}]*\}|[\w$]+)\s*=\s*([\w$]+)\b[^;\n]*;/g)].forEach((m) => {
      if (!names.has(m[2])) return;
      namesIn(m[1]).forEach((name) => { if (!names.has(name)) { names.add(name); grown = true; } });
    });
  }
  return [...names];
}

// → the `file: statement` lines that use a binding of optionalPlugin with no guard in the same top-level statement.
function unguardedTopLevelUses(source) {
  const names = optionalBindings(source);
  // A file that returns early without its plugins (`if (!requirePlugins([...])) return;`) never reaches its top-level statements.
  if (!names.length || /^if \(!requirePlugins\(/m.test(source)) return [];
  return topLevelStatements(source).filter((statement) => {
    // Text is not code: a `?` placeholder in a SQL template is no guard.
    const code = statement.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")
      .replace(/`(?:\\.|[^`\\])*`/g, (text) => (text.match(/\$\{[^}]*\}/g) || []).join(' '));
    if (/optionalPlugin\(/.test(code) || /&&|\|\||\?|^if\b|\bif\s*\(/.test(code)) return false;
    return names.some((name) => new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\s*(\\(|\\.)`).test(code));
  }).map((statement) => statement.split('\n')[0].trim());
}

test('rule 27: a top-level call or member read of an optionalPlugin binding with no guard is a violation', () => {
  const head = "const { makeThing } = optionalPlugin(() => require('../plugins/x/y'));\n";
  assert.deepEqual(unguardedTopLevelUses(`${head}const thing = makeThing();\n`), ['const thing = makeThing();']);
  assert.deepEqual(unguardedTopLevelUses(`${head}const thing = makeThing ? makeThing() : null;\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}const thing = makeThing && makeThing();\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}test('a', () => {\n  const thing = makeThing();\n});\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}const unplaced = (h) => makeThing(h);\n`), []);
  assert.deepEqual(unguardedTopLevelUses("const mod = optionalPlugin(() => require('../plugins/x/y'));\nconst v = mod.value;\n"), ['const v = mod.value;']);
  assert.deepEqual(unguardedTopLevelUses("const mod = optionalPlugin(() => require('../plugins/x/y'));\nconst v = mod.value || 1;\n"), []);
});

test('rule 27 (names handed on): a name destructured or read from an optionalPlugin binding is judged like the binding', () => {
  const head = "const J = optionalPlugin(() => require('../plugins/x/y'));\nconst { db, free, S } = J;\n";
  assert.deepEqual(unguardedTopLevelUses(`${head}db.prepare('x').run();\n`), ["db.prepare('x').run();"]);
  assert.deepEqual(unguardedTopLevelUses(`${head}const id = free(1);\n`), ['const id = free(1);']);
  assert.deepEqual(unguardedTopLevelUses(`${head}const v = S.value;\n`), ['const v = S.value;']);
  assert.deepEqual(unguardedTopLevelUses(`${head}for (const k of [S]) {\n  test('a', () => { free(k); });\n}\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}for (const k of free(1)) {\n  test('a', () => { free(k); });\n}\n`), ['for (const k of free(1)) {']);
  assert.deepEqual(unguardedTopLevelUses(`${head}const v = db ? db.prepare('x') : null;\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}db.prepare(\`INSERT INTO t VALUES (?)\`).run(1);\n`), ['db.prepare(`INSERT INTO t VALUES (?)`).run(1);']);
  assert.deepEqual(unguardedTopLevelUses(`${head}if (!requirePlugins(['x'])) return;\ndb.prepare('x').run();\n`), []);
  assert.deepEqual(unguardedTopLevelUses(`${head}test('a', () => {\n  db.prepare('x');\n});\n`), []);
});

test('rule 27: no test file of the server uses an optionalPlugin binding at its top level without a guard', () => {
  const violations = [];
  filesIn(SERVER_SRC).filter((file) => /\.test\.js$|Fixture\.js$|Fixtures\.js$/.test(file)).forEach((file) => {
    unguardedTopLevelUses(fs.readFileSync(file, 'utf8')).forEach((line) => violations.push(`${path.relative(SERVER_SRC, file)}: ${line}`));
  });
  assert.deepEqual(violations, []);
});
