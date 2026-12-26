#!/usr/bin/env node
/**
 * Architecture documentation site (specs/tech/architecture-docs-site.md).
 *
 *   node scripts/architecture/build.mjs --check              # rules 2–5 and the boundaries ratchet: exit 1 and say what to fix
 *   node scripts/architecture/build.mjs --write-baseline     # rewrite docs/architecture/baseline.json: only removes stale entries and lowers counts
 *   node scripts/architecture/build.mjs --write-baseline --allow-new  # also ADDS entries — only for the PR that seeds the baseline
 *   node scripts/architecture/build.mjs --out <file>         # build the self-contained HTML
 *   node scripts/architecture/build.mjs --out <file> --open  # build, then open it in the default browser
 *   node scripts/architecture/build.mjs --snapshot           # build docs/architecture/index.html (the release snapshot)
 *
 * `npm run docs:check`, `docs:build` and `docs:open` wrap these. The pipeline is load → extract → link → render; the
 * pieces are exported so the tests can run them on fixtures.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { listAnalysedFiles, listTrackedFiles, analyseRepo } from './extract.mjs';
import { readSpecs, buildTree } from './specs.mjs';
import { runChecks, nextBaseline, kitAdditions } from './check.mjs';
import { buildSite, renderHtml } from './render.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Local build of `docs:open` / `docs:build`: git-ignored (rule 9). */
export const LOCAL_OUT = 'docs/architecture/.build/index.html';
export const SNAPSHOT_OUT = 'docs/architecture/index.html';
export const BASELINE_FILE = 'docs/architecture/baseline.json';

/** The frozen violations (`{ key: count }`); a missing file is an empty baseline. */
export function readBaseline(root = ROOT) {
  const file = path.join(root, BASELINE_FILE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).entries || {} : {};
}

export function writeBaseline(entries, root = ROOT) {
  const about = 'The architecture ratchet (specs/tech/architecture-boundaries.md rule 12): what is still tolerated. It only shrinks; never add an entry to make a check pass.';
  fs.writeFileSync(path.join(root, BASELINE_FILE), `${JSON.stringify({ about, entries }, null, 2)}\n`);
}

/** Everything the checks and the renderer need, read from the working tree. */
export async function loadAll(root = ROOT) {
  const model = await import(pathToFileURL(path.join(root, 'docs/architecture/model.mjs')).href);
  const files = listAnalysedFiles(root);
  const analysis = analyseRepo(root, files);
  const { specs, indexCode, indexCited } = readSpecs(root);
  const tree = buildTree(listTrackedFiles(root));
  return { root, model, files, analysis, specs, indexCode, indexCited, tree, baseline: readBaseline(root) };
}

/** The paths the working tree's branch adds to `base` (`git diff --diff-filter=A base...HEAD`); empty when the ref is unknown. */
export function addedSince(base, root = ROOT) {
  const r = spawnSync('git', ['diff', '--name-only', '--diff-filter=A', `${base}...HEAD`], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}

/** The version and commit the site is built from. */
export function buildStamp(root = ROOT, now = new Date()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return { version: pkg.version, date: now.toISOString().slice(0, 10), commit: r.status === 0 ? r.stdout.trim() : '' };
}

function openFile(file) {
  const cmd = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : ['xdg-open', [file]];
  spawnSync(cmd[0], cmd[1], { stdio: 'ignore' });
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => argv.includes(name);
  const value = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };

  const data = await loadAll();
  const result = runChecks(data);

  if (flag('--write-baseline')) {
    const { entries, refused } = nextBaseline(data.baseline, result.violations, { allowNew: flag('--allow-new') });
    if (refused.length) {
      console.error(`docs:baseline refuses to add or raise ${refused.length} entr${refused.length === 1 ? 'y' : 'ies'} (fix the code instead; --allow-new is only for the PR that seeds the baseline):\n${refused.slice(0, 20).join('\n')}${refused.length > 20 ? `\n… and ${refused.length - 20} more` : ''}`);
      process.exit(1);
    }
    writeBaseline(entries);
    console.log(`Wrote ${BASELINE_FILE}: ${Object.keys(entries).length} entries (${Object.keys(data.baseline).length} before).`);
    return;
  }

  if (flag('--check')) {
    for (const w of result.warnings.slice(0, 5)) console.warn(w);
    if (result.warnings.length > 5) console.warn(`! … and ${result.warnings.length - 5} more spec path warning(s) (shown on the spec pages of the site)`);
    if (result.errors.length) {
      console.error(result.errors.join('\n\n'));
      console.error(`\ndocs:check failed: ${result.errors.length} problem(s). See docs/architecture/README.md.`);
      process.exit(1);
    }
    console.log(`docs:check OK — ${data.files.length} files in ${data.model.components.length} components, ${data.specs.length} specs read, ${data.model.sequences.length} sequences verified.`);
    const kit = kitAdditions({ added: addedSince(value('--base') || 'origin/master'), mapping: result.mapping });
    if (kit.length) console.log(`docs:check notice — ${kit.length} file(s) added to the shared UI kit by this branch (any page group may import them; a component of one page takes its group's name prefix, model.mjs):\n${kit.map((f) => `  ${f}`).join('\n')}`);
    return;
  }

  const out = value('--out') || (flag('--snapshot') ? SNAPSHOT_OUT : LOCAL_OUT);
  const site = buildSite({ ...data, mapping: result.mapping, specCheck: result.specCheck, stamp: buildStamp() });
  const target = path.resolve(ROOT, out);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, renderHtml(site));
  console.log(`Built ${path.relative(ROOT, target)} (${(fs.statSync(target).size / 1024 / 1024).toFixed(1)} MB, ${Object.keys(site.views).length} views).`);
  if (flag('--open')) openFile(target);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
