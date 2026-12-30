#!/usr/bin/env node
/**
 * No path of a developer's machine in a test (specs/tech/ci-lite-local-proof.md rule 21).
 *
 *   node scripts/check-machine-paths.mjs        # exit 1 when a test file or an E2E file holds such a literal
 *
 * A string literal that starts at `/private/tmp`, `/private/var`, `/var/folders` or `/Users/<name>/Documents` (Desktop, Downloads, Library) exists on one Mac only: four
 * E2E specs of #1381 wrote their captures there, green locally, and stopped the v4.33.0 release on Linux. `'/Users/adrien/db.sqlite'` or
 * `'/Users/me/'` are made-up paths that name no folder of a machine, and do not match. Scope: `e2e/` and every `*.test.*` / `*.spec.*` file the repository tracks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { laidFiles } from './lib/pluginLockFiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MACHINE_PATH = /(['"`])(?:file:\/\/)?(\/private\/(?:tmp|var)|\/var\/folders|\/Users\/[^/'"`\s]+\/(?:Documents|Desktop|Downloads|Library))(?=[/'"`])/;
const SCOPE = /^e2e\/.+\.[cm]?jsx?$|\.(?:test|spec)\.[cm]?jsx?$/;

/** The lines of `text` (1-based) that open a string literal on a machine path. */
export function machinePaths(text) {
  return text.split('\n').flatMap((line, i) => {
    const m = MACHINE_PATH.exec(line);
    return m ? [{ line: i + 1, literal: m[2] }] : [];
  });
}

/** Whether a tracked file is read: the E2E folder, and any test or spec file. */
export const inScope = (file) => SCOPE.test(file);

export function main() {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0');
  const files = [...tracked, ...laidFiles(ROOT)].filter((f) => f && inScope(f) && fs.existsSync(path.join(ROOT, f)));
  const found = files.flatMap((f) => machinePaths(fs.readFileSync(path.join(ROOT, f), 'utf8')).map((hit) => `${f}:${hit.line}  ${hit.literal}…`));
  if (!found.length) { console.log(`machine paths: ${files.length} test and E2E files read, none holds a path of a developer's machine.`); return 0; }
  console.error(`Un test écrit un chemin de la machine de son auteur (il n'existe pas sur Linux) :\n  ${found.join('\n  ')}\nUtiliser os.tmpdir() / fs.mkdtempSync, ou un chemin relatif au dépôt.`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
