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
  return statements.filter((statement) => !deferred.test(statement));
}

function optionalBindings(source) {
  const names = new Set();
  [...source.matchAll(/(?:const|let)\s+(\{[^}]*\}|[\w$]+)\s*=\s*optionalPlugin\(/g)].forEach((m) => {
    if (m[1].startsWith('{')) m[1].slice(1, -1).split(',').forEach((part) => { const alias = part.split(':').pop().trim(); if (alias) names.add(alias); });
    else names.add(m[1]);
  });
  return [...names];
}

// → the `file: statement` lines that use a binding of optionalPlugin with no guard in the same top-level statement.
function unguardedTopLevelUses(source) {
  const names = optionalBindings(source);
  // A file that returns early without its plugins (`if (!requirePlugins([...])) return;`) never reaches its top-level statements.
  if (!names.length || /^if \(!requirePlugins\(/m.test(source)) return [];
  return topLevelStatements(source).filter((statement) => {
    if (/optionalPlugin\(/.test(statement) || /&&|\|\||\?|^if\b|\bif\s*\(/.test(statement)) return false;
    const code = statement.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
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

test('rule 27: no test file of the server uses an optionalPlugin binding at its top level without a guard', () => {
  const violations = [];
  filesIn(SERVER_SRC).filter((file) => /\.test\.js$|Fixture\.js$|Fixtures\.js$/.test(file)).forEach((file) => {
    unguardedTopLevelUses(fs.readFileSync(file, 'utf8')).forEach((line) => violations.push(`${path.relative(SERVER_SRC, file)}: ${line}`));
  });
  assert.deepEqual(violations, []);
});
