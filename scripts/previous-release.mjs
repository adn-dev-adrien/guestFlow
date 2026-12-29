#!/usr/bin/env node
/**
 * The release a new one is compared with (specs/hosting/self-update-and-releases.md rule 60): the newest PUBLISHED
 * release below the version, never the newest tag — a tag whose release failed, or a hotfix tag off master, is not a
 * release the instances were offered.
 *
 *   node scripts/previous-release.mjs [X.Y.Z]   prints the tag (vA.B.C), or nothing when no earlier release exists
 *
 * Without a version: the newest published release.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const parse = (tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag)?.slice(1).map(Number) ?? null;
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** `releases`: [{ tagName, isDraft, isPrerelease }] as `gh release list --json` gives them. */
export function previousRelease(version, releases) {
  const limit = version ? parse(`v${version}`) : null;
  const tags = releases
    .filter((r) => !r.isDraft && !r.isPrerelease)
    .map((r) => [r.tagName, parse(r.tagName)])
    .filter(([, v]) => v && (!limit || compare(v, limit) < 0))
    .sort((a, b) => compare(b[1], a[1]));
  return tags.length ? tags[0][0] : '';
}

export function publishedReleases() {
  return JSON.parse(execFileSync('gh', ['release', 'list', '--limit', '1000', '--json', 'tagName,isDraft,isPrerelease'], { encoding: 'utf8' }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] || null;
  if (version && !parse(`v${version}`)) { process.stderr.write(`✗ not a version: ${version}\n`); process.exit(2); }
  process.stdout.write(`${previousRelease(version, publishedReleases())}\n`);
}
