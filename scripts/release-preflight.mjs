#!/usr/bin/env node
/**
 * The release skill's pre-flight (`npm run release:preflight [X.Y.Z] [--hotfix]`, specs/hosting/self-update-and-releases.md rule 59):
 * the weekly runs on master (ci-lite-local-proof rule 22), the plugin removal matrix (plugin-removal-resilience rule 37)
 * and the plugin packages judged as the release's `package` job will (plugins-phase-4-registry rule 27). One summary line
 * per step; every step runs, the exit code is 1 when the matrix or the packages failed; a red weekly run prints `READ` (rule 59). The suites are not here: the proof of step 5 runs them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { previousRelease, publishedReleases } from './previous-release.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const sh = (cmd, args, cwd = ROOT) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
};

const weekly = (workflow) => () => {
  const r = spawnSync('gh', ['run', 'list', '--workflow', workflow, '--branch', 'master', '--limit', '1', '--json', 'conclusion,createdAt,url'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`gh run list ${workflow} failed: ${r.stderr.trim()}`);
  const [run] = JSON.parse(r.stdout);
  if (!run) throw new Error(`${workflow}: no run on master`);
  if (run.conclusion !== 'success') throw Object.assign(new Error(`${workflow}: ${run.conclusion || 'still running'} (${run.url}) — name its cause, fixed on master or not, in the report`), { verdictOnly: true });
  return `${run.createdAt} ${run.url}`;
};

function packages(version) {
  const apps = path.join(ROOT, 'server', 'src', 'plugins');
  for (const plugin of fs.readdirSync(apps)) {
    const dir = path.join(apps, plugin, 'apps');
    if (!fs.existsSync(dir)) continue;
    for (const app of fs.readdirSync(dir)) {
      const appDir = path.join(dir, app);
      if (!fs.existsSync(path.join(appDir, 'package.json'))) continue;
      sh('npm', ['ci'], appDir);
      sh('npm', ['run', 'build'], appDir);
    }
  }
  sh('node', ['scripts/build-plugin-packages.mjs', '--published']);
  const prev = previousRelease(version, publishedReleases());
  const prevDir = path.join(ROOT, 'prev-dist');
  fs.rmSync(prevDir, { recursive: true, force: true });
  fs.mkdirSync(prevDir);
  try {
    if (prev) sh('gh', ['release', 'download', prev, '-p', '*.tgz', '-D', 'prev-dist']);
    sh('node', ['scripts/check-plugin-versions.mjs', '--built', 'plugins-dist', '--previous', 'prev-dist']);
  } finally { fs.rmSync(prevDir, { recursive: true, force: true }); }
  return prev ? `compared with ${prev}` : 'no earlier release';
}

/** The ordered steps: { name, run } — `run` returns a detail line or throws. An urgent fix (`--hotfix`, rule 63) runs no matrix. */
export function preflightPlan(version = null, { hotfix = false } = {}) {
  return [
    { name: 'weekly unit-tests.yml', run: weekly('unit-tests.yml') },
    { name: 'weekly e2e.yml', run: weekly('e2e.yml') },
    ...(hotfix ? [] : [{ name: 'removal matrix', run: () => sh('npm', ['run', 'removal:all']) }]),
    { name: 'plugin packages', run: () => packages(version) },
  ];
}

function main() {
  const version = process.argv.slice(2).find((a) => !a.startsWith('--')) || null;
  let red = 0;
  for (const step of preflightPlan(version, { hotfix: process.argv.includes('--hotfix') })) {
    const t0 = Date.now();
    let verdict = 'ok  ';
    let detail = '';
    try { detail = step.run() || ''; } catch (e) {
      detail = e.message;
      // A red weekly run is a verdict to read, not a gate: the skill decides whether its cause is still on master.
      if (e.verdictOnly) verdict = 'READ'; else { verdict = 'FAIL'; red += 1; }
    }
    process.stdout.write(`${verdict} ${step.name} (${Math.round((Date.now() - t0) / 1000)}s) ${detail}\n`);
  }
  return red ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
