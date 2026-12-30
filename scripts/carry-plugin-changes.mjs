#!/usr/bin/env node
/**
 * Carries what a branch changed in the folder of a plugin that has left git to the clone of the plugin's repository
 * (specs/plugins/plugin-repositories.md rule 17): its files, and its `versions.d/` fragments. For a merge that stops on
 * « modify/delete » under `server/src/plugins/<id>/` or `client/src/plugins/<id>/`.
 *
 *   node scripts/carry-plugin-changes.mjs <from> <to> [--clones <dir>]     # default <dir>: ../../plugins
 *
 * `<from>`: the last commit already carried (the merge base); `<to>`: the branch. The clones are changed, not committed.
 * Then, here: `git rm -rq --cached` the plugin's paths and its fragments, and `fetch-plugins.mjs` once the lock names the new commits.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lockOf } from './lib/pluginLockFiles.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, args, input) => execFileSync('git', args, { cwd, input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });

/** → the ids whose clone was changed. Every clone concerned is checked before the first one is touched. */
export function carry(from, to, { root = ROOT, clones }) {
  const range = git(root, ['merge-base', from, to]).toString().trim();
  const diff = (args) => git(root, ['diff', '--binary', '--no-renames', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', range, to, ...args]);
  const todo = [];
  for (const id of Object.keys(lockOf(root))) {
    const server = `server/src/plugins/${id}`;
    const client = `client/src/plugins/${id}`;
    const patches = [
      [diff([`--relative=${server}/`, '--', `${server}/manifest.json`]), []],
      [diff([`--relative=${server}/`, '--', server, `:!${server}/manifest.json`]), ['--directory=server']],
      [diff([`--relative=${client}/`, '--', client]), ['--directory=client']],
      [diff(['--', `versions.d/${id}--*`]), []],
    ].filter(([patch]) => patch.length);
    if (patches.length) todo.push({ id, patches, clone: path.join(clones, id) });
  }
  for (const { id, clone } of todo) {
    if (!fs.existsSync(path.join(clone, 'manifest.json'))) throw new Error(`${id}: no clone in ${clone}`);
    if (git(clone, ['status', '--porcelain']).length) throw new Error(`${id}: ${clone} is not clean`);
  }
  for (const { id, patches, clone } of todo) {
    for (const [patch, where] of patches) {
      try { git(clone, ['apply', '--3way', ...where], patch); } catch (error) {
        throw new Error(`${id}: to finish by hand in ${clone}: ${error.stderr.toString().trim()}`);
      }
    }
  }
  return todo.map(({ id }) => id);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--clones');
  const clones = path.resolve(at === -1 ? path.join(ROOT, '..', '..', 'plugins') : args.splice(at, 2)[1] || '');
  if (args.length !== 2) {
    console.error('usage: carry-plugin-changes.mjs <from> <to> [--clones <dir>]');
    process.exit(2);
  }
  try {
    const ids = carry(args[0], args[1], { clones });
    console.log(ids.length ? `carried to their clones, to commit there: ${ids.join(', ')}` : 'no plugin of the lock changed');
  } catch (error) {
    console.error(`carry-plugin-changes: ${error.message}`);
    process.exit(1);
  }
}
