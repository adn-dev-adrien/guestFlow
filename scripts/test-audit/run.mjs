#!/usr/bin/env node
/**
 * Test redundancy audit — specs/tech/test-redundancy-audit.md rule 9. Not part of `verify`, not part of any CI.
 *
 *   node scripts/test-audit/run.mjs                              # every suite, then the report
 *   node scripts/test-audit/run.mjs --suite server               # one suite (the others come from the cache)
 *   node scripts/test-audit/run.mjs --sample 20                  # 20 files per package + the rule 2 calibration
 *   node scripts/test-audit/run.mjs --report-only                # rebuild candidates.json and index.html from the cache
 *   options: --jobs N (Vitest files in parallel, default 4)  --force (forget the cache)  --no-calibrate
 *
 * Output: docs/rapports/2026-12-test-redundancy-audit/{index.html,candidates.json,calibration.md}.
 * An optional `classification.json` next to them ({ "<test file>": { "verdict": "delete|merge|keep", "note": "…" } })
 * fills the delete / merge / keep column once reviewers have classified the candidates (rule 6).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, WORK, REPORT_DIR } from './tools.mjs';
import { PACKAGES, packagesOfSuite, discoverTestFiles, pickSample, measurePackage, readReduced, calibrate } from './coverage.mjs';
import { citationsOf, findRedundantFiles, extractPackageTests, findDuplicateTests, MIN_BODY_NODES } from './redundancy.mjs';
import { buildReport } from './report.mjs';
import { readSpecEntries } from '../check-spec-coverage.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const log = (m) => console.log(`[test-audit] ${m}`);

const SUITES = ['server', 'client', 'guest', 'studio', 'control-plane'];
const only = opt('suite');
if (only && !SUITES.includes(only)) { console.error(`Unknown suite ${only}. One of: ${SUITES.join(', ')}`); process.exit(2); }
const sample = Number(opt('sample', 0)) || 0;
const jobs = Number(opt('jobs', 4));
/** The figure the spec gives for `npm run verify`, used to turn a share of test time into minutes. */
const VERIFY_BASE_MIN = 28;

const posix = (p) => p.split(path.sep).join('/');

/** Every test file the spec gate reads (e2e and the other suites included): a rule stays cited if any of them cites it. */
function allTestFiles() {
  const out = [];
  const walk = (dir, match) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.test-audit-work') walk(full, match); } else if (match(full)) out.push(posix(path.relative(ROOT, full)));
    }
  };
  const isTest = (f) => /\.(test|unit\.test|spec)\.[jt]sx?$/.test(f) || /\/tests\/.*\.js$/.test(f);
  for (const d of ['server/src', 'client/src', 'e2e', 'control-plane/server/src', 'control-plane/client/src']) walk(path.join(ROOT, d), isTest);
  return [...new Set(out)];
}

function familyOf(file, pkg, specDomains, cited) {
  const m = /^server\/src\/plugins\/([^/]+)\//.exec(file);
  if (m && pkg === 'server') return m[1] === 'guest-app' && file.includes('/apps/') ? 'guest-app (appli)' : `plugin ${m[1]}`;
  if (PACKAGES[pkg].kind === 'vitest') {
    const rel = file.slice(PACKAGES[pkg].dir.length + 1).replace(/^src\//, '');
    const seg = rel.split('/').filter((s) => s !== '__tests__');
    return seg.length > 1 ? seg[0] : '(racine)';
  }
  const first = [...cited][0];
  const spec = first && first.split(':')[0];
  return (spec && specDomains.get(spec)) || '(sans spec citée)';
}

async function main() {
  const wanted = only ? [only] : SUITES;
  const wantedPackages = wanted.flatMap(packagesOfSuite);
  fs.mkdirSync(WORK, { recursive: true });

  // 1. Measure (or reuse the cache).
  const calibrations = [];
  const unparsed = {};
  for (const pkg of Object.keys(PACKAGES)) {
    if (!wantedPackages.includes(pkg) && !flag('report-only')) continue;
    if (flag('report-only')) continue;
    const all = discoverTestFiles(pkg);
    const files = pickSample(all, sample);
    const m = await measurePackage(pkg, { files, jobs, force: flag('force'), log });
    unparsed[pkg] = m.unparsed;
    if (sample && !flag('no-calibrate')) {
      log(`${pkg}: calibration on ${files.length} file(s)`);
      const cal = await calibrate(pkg, files);
      cal.unparsed = unparsed[pkg] || [];
      fs.writeFileSync(path.join(WORK, pkg, 'calibration.json'), JSON.stringify(cal));
      log(`${pkg}: ${cal.equal}/${cal.n} files identical alone and in the batch`);
      calibrations.push(cal);
    }
  }

  // 2. Analyse every package that has a cache (the others are simply absent from the report).
  const entries = readSpecEntries();
  const knownSpecs = new Set(entries.map(([f]) => f.replace(/\.md$/, '').toLowerCase()));
  const specDomains = new Map(entries.map(([f, , rel]) => [f.replace(/\.md$/, '').toLowerCase(), rel.split('/')[1]]));
  const citations = new Map();
  for (const f of allTestFiles()) citations.set(f, citationsOf(fs.readFileSync(path.join(ROOT, f), 'utf8'), knownSpecs));
  const ruleCounts = new Map();
  for (const set of citations.values()) for (const r of set) ruleCounts.set(r, (ruleCounts.get(r) || 0) + 1);

  const classification = fs.existsSync(path.join(REPORT_DIR, 'classification.json')) ? JSON.parse(fs.readFileSync(path.join(REPORT_DIR, 'classification.json'), 'utf8')) : {};
  const suites = {};
  const items = [];
  const famAgg = new Map();
  const sampled = Boolean(sample);

  for (const suite of SUITES) {
    for (const pkg of packagesOfSuite(suite)) {
      const records = readReduced(pkg);
      if (!records.length) continue;
      const s = suites[suite] || (suites[suite] = { packages: [], tests: 0, files: 0, ms: 0, redundantTests: 0, redundantFiles: 0, redundantMs: 0, unmeasured: 0, duplicateGroups: {} });
      s.packages.push(pkg);
      const res = findRedundantFiles(records, { citations, ruleCounts });
      const byFile = new Map(records.map((r) => [r.file, r]));
      s.files += records.length;
      s.tests += records.reduce((a, r) => a + r.tests, 0);
      s.ms += records.reduce((a, r) => a + r.ms, 0);
      s.unmeasured += res.unmeasured.length;
      for (const r of records) {
        const fam = familyOf(r.file, pkg, specDomains, citations.get(r.file) || new Set());
        const a = famAgg.get(`${suite}|${fam}`) || { family: fam, suite, tests: 0, redundantTests: 0, files: 0, redundantFiles: 0 };
        a.tests += r.tests; a.files += 1; famAgg.set(`${suite}|${fam}`, a);
      }
      for (const r of res.redundant) {
        const rec = byFile.get(r.file);
        const fam = familyOf(r.file, pkg, specDomains, citations.get(r.file) || new Set());
        famAgg.get(`${suite}|${fam}`).redundantTests += rec.tests;
        s.redundantTests += rec.tests; s.redundantFiles += 1; s.redundantMs += rec.ms;
        const c = classification[r.file];
        items.push({
          type: 'file', suite, package: pkg, family: fam, name: r.file, tests: rec.tests, ms: rec.ms, elements: r.elements,
          rules: r.rules, coveredBy: r.coveredBy, verdict: c?.verdict || null, note: c?.note || '',
          reason: `Aucune ligne ni branche qui ne soit couverte par un autre fichier${r.rules.length ? `, et ${r.rules.length} règle(s) citée(s) encore ailleurs` : ''}.`,
        });
      }
      const tests = extractPackageTests(records.map((r) => r.file), knownSpecs);
      const groups = findDuplicateTests(tests);
      for (const gr of groups) {
        s.duplicateGroups[gr.kind] = (s.duplicateGroups[gr.kind] || 0) + 1;
        const fam = familyOf(gr.members[0].file, pkg, specDomains, citations.get(gr.members[0].file) || new Set());
        items.push({
          type: 'dup', suite, package: pkg, family: fam, name: `${gr.members[0].title}${gr.members.length > 1 ? ` (+${gr.members.length - 1})` : ''}`, kind: gr.kind, members: gr.members,
          verdict: null, note: '',
          reason: { exact: 'Corps de test identique (valeurs comprises).', shape: 'Corps identique aux valeurs près : à fusionner en test à tableau.', 'title-rule': 'Même titre, même règle de spec citée.' }[gr.kind],
        });
      }
    }
  }

  const sum = (k) => Object.values(suites).reduce((a, s) => a + s[k], 0);
  const totalMs = sum('ms');
  const files = items.filter((i) => i.type === 'file');
  const count = (v) => files.filter((i) => (i.verdict || 'todo') === v).length;
  const data = {
    sample: sampled ? sample : 0,
    minBodyNodes: MIN_BODY_NODES,
    suites,
    families: [...famAgg.values()].filter((f) => f.redundantTests > 0).sort((a, b) => b.redundantTests - a.redundantTests),
    classification: { delete: count('delete'), merge: count('merge'), keep: count('keep'), todo: count('todo') },
    duplicateTotal: Object.values(suites).reduce((a, s) => a + Object.values(s.duplicateGroups).reduce((x, y) => x + y, 0), 0),
    gain: { tests: sum('redundantTests'), files: sum('redundantFiles'), verifyMs: totalMs ? (sum('redundantMs') / totalMs) * VERIFY_BASE_MIN * 60000 : 0, verifyBaseMin: VERIFY_BASE_MIN },
    items,
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORT_DIR, 'candidates.json'), `${JSON.stringify({ ...data, generatedAt: new Date().toISOString() }, null, 1)}\n`);
  fs.writeFileSync(path.join(REPORT_DIR, 'index.html'), buildReport(data));
  if (sample) writeCalibrationMd();
  log(`report: ${path.join(REPORT_DIR, 'index.html')}`);
}

function writeCalibrationMd() {
  const rows = [];
  for (const pkg of Object.keys(PACKAGES)) {
    const f = path.join(WORK, pkg, 'calibration.json');
    if (fs.existsSync(f)) rows.push(JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  if (!rows.length) return;
  const lines = [
    '# Calibration of the per-file coverage (rule 2)', '',
    'Method: for each sampled file, the coverage the batch run attributes to it (node:test: one runner invocation over the sample, every process tagged with its owner file; Vitest: the per-file processes run four at a time) is compared with the coverage of that file run alone, nothing else running. « Identical » means the same sets of statement lines and branch arms of production code.', '',
    '| Package | Runner | Files | Identical | Different | Different and explained by the code | Unmeasured |', '|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.package} | ${r.kind === 'node' ? 'node:test' : 'Vitest'} | ${r.n} | ${r.equal} | ${r.n - r.equal} | ${r.rows.filter((x) => !x.equal && x.aloneVariance?.explained).length} | ${r.rows.filter((x) => x.unmeasured).length} |`), '',
  ];
  lines.push(
    '## What the calibration taught', '',
    '- Branch arms are keyed by their position in the source (`type@line:column#arm`), never by the converter\'s running index: that index depends on which V8 blocks a given process reported and gave the same arm another number from one run to the next.',
    '- The converter annotates the AST it is given: a tree reused for a second dump gave other arms than a fresh one. The audit parses the script again for every conversion.',
    '- A file can differ between two runs alone when the code it runs has a timing-dependent path (a race between a callback and a commit, an effect that may or may not fire). The columns « Alone, rerun » show that such a difference is the code\'s, not the attribution. A redundancy verdict that leans on such an arm is one more reason for the reviewer of rule 6 to look at the file.', '',
  );
  for (const r of rows) {
    const bad = r.rows.filter((x) => !x.equal);
    lines.push(`## ${r.package}`, '', `${r.equal} of ${r.n} files identical (${r.rows.reduce((a, x) => a + (x.elements || 0), 0)} covered elements compared).`);
    if (r.unparsed.length) lines.push('', `Scripts the AST parser refused (their coverage is absent from both measures): ${r.unparsed.join(', ')}.`);
    if (bad.length) {
      lines.push('', '| File | In batch only | Alone only | Alone, rerun | Examples |', '|---|---|---|---|---|');
      for (const x of bad) lines.push(`| ${x.file} | ${x.onlyBatch ?? '-'} | ${x.onlyAlone ?? '-'} | ${x.aloneVariance ? `${x.aloneVariance.flickering} element(s) vary between ${x.aloneVariance.runs} alone runs${x.aloneVariance.explained ? ', which accounts for the difference' : ', which does not account for it'}` : '-'} | ${(x.sample || [x.note]).map((s) => `\`${s}\``).join(' ')} |`);
    }
    lines.push('');
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORT_DIR, 'calibration.md'), `${lines.join('\n')}\n`);
}

await main();
