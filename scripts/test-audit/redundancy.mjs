/**
 * Redundancy of the tests of one package — specs/tech/test-redundancy-audit.md rules 3, 4, 5 and 7.
 *
 * Pure functions over recorded coverage (`coverage.mjs`) and test sources; no process is run here.
 *
 *   findRedundantFiles(records, { citations, ruleCounts })   rules 4 and 5: unique contribution, greedy by cost
 *   findDuplicateTests(files)                                 rule 7: identical bodies, identical title + cited rule
 *
 * Cost of a file is its measured duration (wall time of its process(es) for node:test, of the Vitest file run for the
 * Vitest suites). No flakiness history is read: the repository keeps none, so the order is duration, then test count.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, babelParser } from './tools.mjs';
import { parseCitations, SPEC_MENTION } from '../spec-rule-citations.mjs';
import { citationFiles } from '../check-spec-coverage.mjs';

// ── Rule 3: which rules a file cites ─────────────────────────────────────────

/** `spec:rule` set per test file, read with the parser `check-spec-coverage.mjs` uses. */
export function citationsOf(source, knownSpecs) {
  return new Set(parseCitations(source, knownSpecs).map((c) => `${c.spec}:${c.rule}`));
}

// ── Rules 4 and 5 ────────────────────────────────────────────────────────────

const elementList = (rec) => {
  const out = [];
  for (const [rel, c] of Object.entries(rec.cov || {})) {
    for (const l of c.l) out.push(`${rel}:L${l}`);
    for (const b of c.b) out.push(`${rel}:B${b}`);
  }
  return out;
};

/**
 * @param {Array<{file: string, ms: number, tests: number, failed: number, measured: boolean, cov: object}>} records
 * @param {{citations: Map<string, Set<string>>, ruleCounts: Map<string, number>}} ctx
 *   `citations`: spec:rule cited by each file; `ruleCounts`: how many kept test files of the whole repository cite each
 *   rule (shared across packages, updated in place as files are marked redundant).
 * @returns {{
 *   redundant: Array<{file: string, ms: number, tests: number, elements: number, rules: string[], coveredBy: string[]}>,
 *   kept: Array<{file: string, reason: string, unique: number, ms: number, tests: number, soleRules: string[]}>,
 *   unmeasured: Array<{file: string, reason: string}>,
 * }}
 */
export function findRedundantFiles(records, { citations = new Map(), ruleCounts = new Map() } = {}) {
  const ids = new Map();
  const idOf = (s) => { let i = ids.get(s); if (i === undefined) { i = ids.size; ids.set(s, i); } return i; };
  const info = records.map((r) => ({ rec: r, els: Int32Array.from(elementList(r), idOf) }));
  const counts = new Uint32Array(ids.size);
  // specs/tech/test-redundancy-audit.md rule 5: a file covers only if it ran at least one test and none failed; a failed file's
  // coverage is partial and an all-skipped file proves nothing, so neither can stand in for another.
  const covers = (r) => r.measured && r.failed === 0 && r.tests - (r.skipped || 0) > 0;
  for (const f of info) if (covers(f.rec)) for (const e of f.els) counts[e] += 1;

  const unmeasured = [];
  const eligible = [];
  for (const f of info) {
    const r = f.rec;
    if (r.partial) unmeasured.push({ file: r.file, reason: 'one of its processes started and left no coverage (killed, crashed): its coverage is partial' });
    else if (!r.measured) unmeasured.push({ file: r.file, reason: 'no coverage recorded (the process left no dump)' });
    else if (r.failed > 0) unmeasured.push({ file: r.file, reason: 'failed during the audit run: its coverage is partial' });
    else if (r.tests === 0) unmeasured.push({ file: r.file, reason: 'ran no test' });
    else if (r.tests - (r.skipped || 0) <= 0) unmeasured.push({ file: r.file, reason: 'every test was skipped' });
    else if (f.els.length === 0) unmeasured.push({ file: r.file, reason: 'covers no production code of its package (its subject is a script, a config or another package)' });
    else eligible.push(f);
  }

  const uniqueOf = (f) => { let n = 0; for (const e of f.els) if (counts[e] === 1) n += 1; return n; };
  const initialUnique = new Map(eligible.map((f) => [f.rec.file, uniqueOf(f)]));

  eligible.sort((a, b) => (b.rec.ms - a.rec.ms) || (b.rec.tests - a.rec.tests) || a.rec.file.localeCompare(b.rec.file));

  const redundant = [];
  const keptFiles = [];
  for (const f of eligible) {
    const rules = [...(citations.get(f.rec.file) || [])];
    const soleRules = rules.filter((r) => (ruleCounts.get(r) || 0) < 2);
    let unique = 0;
    for (const e of f.els) if (counts[e] === 1) unique += 1;
    if (unique === 0 && soleRules.length === 0) {
      for (const e of f.els) counts[e] -= 1;
      for (const r of rules) ruleCounts.set(r, (ruleCounts.get(r) || 0) - 1);
      redundant.push({ file: f.rec.file, ms: f.rec.ms, tests: f.rec.tests, elements: f.els.length, rules, coveredBy: [], _els: f.els });
    } else {
      keptFiles.push({
        file: f.rec.file, ms: f.rec.ms, tests: f.rec.tests, unique, soleRules,
        reason: unique > 0 ? `covers ${unique} line(s) or branch arm(s) no other file covers` : `sole citation of ${soleRules.join(', ')}`,
      });
    }
  }
  // Rule 6 input: the kept files that cover each redundant file, smallest set first (greedy cover).
  const keptRecs = info.filter((f) => covers(f.rec) && !redundant.some((r) => r.file === f.rec.file));
  const holders = new Map();
  for (const f of keptRecs) for (const e of f.els) { if (!holders.has(e)) holders.set(e, []); holders.get(e).push(f); }
  for (const r of redundant) {
    const left = new Set(r._els);
    while (left.size && r.coveredBy.length < 8) {
      const score = new Map();
      for (const e of left) for (const h of holders.get(e) || []) score.set(h, (score.get(h) || 0) + 1);
      const best = [...score].sort((a, b) => b[1] - a[1] || a[0].rec.file.localeCompare(b[0].rec.file))[0];
      if (!best) break;
      r.coveredBy.push(best[0].rec.file);
      for (const e of best[0].els) left.delete(e);
    }
    delete r._els;
  }
  const uniqueInitial = Object.fromEntries(initialUnique);
  return { redundant, kept: keptFiles, unmeasured, uniqueInitial };
}

// ── Rule 7: duplicate tests ──────────────────────────────────────────────────

const SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'range', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'errors', 'tokens']);
const TEST_CALLEES = new Set(['it', 'test']);
const SUITE_CALLEES = new Set(['describe', 'suite']);
export const MIN_BODY_NODES = 25;

const isNode = (x) => x && typeof x === 'object' && typeof x.type === 'string';

/** Serialises an AST subtree. `literals: false` abstracts every literal value (rule 7: « literals abstracted »). */
export function serialise(node, { literals }) {
  let size = 0;
  const out = [];
  const walk = (n) => {
    size += 1;
    out.push(n.type);
    switch (n.type) {
      case 'StringLiteral': case 'DirectiveLiteral': out.push(literals ? `=${JSON.stringify(n.value)}` : '=S'); break;
      case 'NumericLiteral': out.push(literals ? `=${n.value}` : '=N'); break;
      case 'BigIntLiteral': out.push(literals ? `=${n.value}` : '=N'); break;
      case 'BooleanLiteral': out.push(literals ? `=${n.value}` : '=B'); break;
      case 'RegExpLiteral': out.push(literals ? `=${n.pattern}/${n.flags}` : '=R'); break;
      case 'TemplateElement': out.push(literals ? `=${JSON.stringify(n.value.cooked)}` : '=T'); break;
      case 'JSXText': out.push(literals ? `=${JSON.stringify(n.value)}` : '=X'); break;
      case 'Identifier': out.push(`=${n.name}`); break;
      default:
    }
    for (const key of Object.keys(n)) {
      if (SKIP_KEYS.has(key)) continue;
      const v = n[key];
      if (Array.isArray(v)) { out.push(`[${key}`); for (const c of v) if (isNode(c)) walk(c); out.push(']'); } else if (isNode(v)) { out.push(`.${key}`); walk(v); }
    }
  };
  walk(node);
  return { text: out.join(' '), size };
}

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

function calleeName(callee) {
  let c = callee;
  while (c) {
    if (c.type === 'Identifier') return c.name;
    if (c.type === 'MemberExpression') c = c.object;
    else if (c.type === 'CallExpression') c = c.callee; // it.each(rows)('title', fn)
    else return null;
  }
  return null;
}

const titleOf = (arg) => {
  if (!arg) return null;
  if (arg.type === 'StringLiteral') return arg.value;
  if (arg.type === 'TemplateLiteral') return arg.quasis.map((q) => q.value.cooked).join('${}');
  return null;
};

/** Every `it` / `test` of a test source with its hashes. Parse failures give an empty list. */
export function extractTests(source, file, knownSpecs) {
  let ast;
  try { ast = babelParser().parse(source, { sourceType: 'unambiguous', plugins: ['jsx'], errorRecovery: true, attachComment: true }); } catch { return []; }
  const primary = [...source.matchAll(SPEC_MENTION)][0]?.[1];
  const tests = [];
  const walk = (n, suites) => {
    if (!isNode(n)) return;
    if (n.type === 'CallExpression') {
      const name = calleeName(n.callee);
      const title = titleOf(n.arguments[0]);
      const fn = n.arguments.find((a) => a && (a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression'));
      if (name && title !== null && fn && (SUITE_CALLEES.has(name) || TEST_CALLEES.has(name))) {
        if (SUITE_CALLEES.has(name)) {
          walk(fn.body, [...suites, title]);
          return;
        }
        const full = [...suites, title].join(' › ').replace(/\s+/g, ' ').trim();
        const lead = (n.leadingComments || []).map((c) => c.value).join('\n');
        const snippet = `${primary ? `specs/x/${primary}.md\n` : ''}${[...suites, title].join('\n')}\n${lead}`;
        const rules = [...new Set(parseCitations(snippet, knownSpecs).map((c) => `${c.spec}:${c.rule}`))].sort();
        const exact = serialise(fn.body, { literals: true });
        const shape = serialise(fn.body, { literals: false });
        tests.push({
          file, line: n.loc?.start.line, title: full, rules, nodes: exact.size,
          exact: sha(exact.text), shape: sha(shape.text),
        });
        return;
      }
    }
    for (const key of Object.keys(n)) {
      if (SKIP_KEYS.has(key)) continue;
      const v = n[key];
      if (Array.isArray(v)) v.forEach((c) => walk(c, suites)); else if (isNode(v)) walk(v, suites);
    }
  };
  walk(ast.program, []);
  return tests;
}

/**
 * Groups of tests that repeat each other, inside and across the files of one package:
 *  - `exact`: same normalised body, literals included (a plain duplicate);
 *  - `shape`: same body once literals are abstracted, values differing (a table-driven test waiting to happen);
 *  - `title-rule`: same full title and same cited rule(s).
 * Bodies under {@link MIN_BODY_NODES} AST nodes are ignored: a one-line assertion repeats by chance.
 *
 * @param {Array<{file: string, line: number, title: string, rules: string[], nodes: number, exact: string, shape: string}>} tests
 */
export function findDuplicateTests(tests) {
  const groups = [];
  const by = (kind, keyOf, pred) => {
    const map = new Map();
    for (const t of tests) {
      if (!pred(t)) continue;
      const k = keyOf(t);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(t);
    }
    for (const members of map.values()) if (members.length > 1) groups.push({ kind, members: members.map(({ file, line, title }) => ({ file, line, title })) });
  };
  by('exact', (t) => t.exact, (t) => t.nodes >= MIN_BODY_NODES);
  const exactKeys = new Set(groups.map((g) => g.members.map((m) => `${m.file}:${m.line}`).join('|')));
  const before = groups.length;
  by('shape', (t) => t.shape, (t) => t.nodes >= MIN_BODY_NODES);
  // A shape group that is exactly an exact group adds nothing.
  const shapeOnly = groups.slice(before).filter((g) => !exactKeys.has(g.members.map((m) => `${m.file}:${m.line}`).join('|')));
  groups.splice(before, groups.length - before, ...shapeOnly);
  by('title-rule', (t) => `${t.title.toLowerCase()}|${t.rules.join(',')}`, (t) => t.rules.length > 0);
  return groups;
}

/** Reads every test file of a package and returns its tests (rule 7 input). */
export function extractPackageTests(files, knownSpecs) {
  return files.flatMap((rel) => extractTests(fs.readFileSync(path.join(ROOT, rel), 'utf8'), rel, knownSpecs));
}

/** Rule 3: the files whose citations count are the gate's own list (`citationFiles`), not a second walk of the tree. */
export const citingFiles = (root = ROOT) => citationFiles(root);

/** Rule 10: phase 2 consumes only the full audit. → `candidates` when its `sample` is 0, throws on the 20-file sample (or any partial run). */
export function assertFullAudit(candidates) {
  if (!candidates || candidates.sample !== 0) throw new Error(`candidates.json is a sample run (sample: ${candidates?.sample}); run the full audit before phase 2`);
  return candidates;
}
