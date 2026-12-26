/**
 * Rule 41 — the human comparison of `sign-release.mjs`, done by the script: the hash of the archive on the (draft) release must be the one
 * the `package` job of the tag's Release run printed with `cat SHA256SUMS`.
 */
import { execFileSync } from 'node:child_process';

/** Does the CI log hold a line ending in `<hash>  <archive>` (sha256sum's format)? */
export function logListsHash(log, archive, hash) {
  const wanted = `${hash.toLowerCase()}  ${archive}`;
  return log.split('\n').some((line) => line.trim().toLowerCase().replace(/\s+/g, '  ').endsWith(wanted.toLowerCase()));
}

/** The log of the latest Release run on the tag; throws when there is none or it did not succeed. */
export function releaseRunLog(tag) {
  const runs = JSON.parse(execFileSync('gh', ['run', 'list', '--workflow', 'Release', '--branch', tag, '--limit', '1', '--json', 'databaseId,conclusion'], { encoding: 'utf8' }));
  if (!runs.length) throw new Error(`no Release run found for ${tag}: not signing`);
  if (runs[0].conclusion !== 'success') throw new Error(`the Release run of ${tag} is ${runs[0].conclusion || 'not finished'}: not signing`);
  return execFileSync('gh', ['run', 'view', String(runs[0].databaseId), '--log'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}
