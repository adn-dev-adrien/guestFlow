#!/usr/bin/env node
/**
 * Rule 10.3 of specs/tech/ci-lite-local-proof.md — the pull request's head SHA must carry a green `local/verify` commit status.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/check-local-proof.mjs <sha>
 *
 * `npm run verify` publishes the status right after pushing, so the check polls (every 20 s, at most 10 minutes) rather than
 * failing on the first miss. A `failure` / `error` fails at once. Exit 0 only on `success`.
 * The decision and the polling loop are pure (injected fetch / sleep / clock) and exported; the CLI only does I/O.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTEXT = 'local/verify';
export const POLL_INTERVAL_MS = 20_000;
export const POLL_TIMEOUT_MS = 10 * 60_000;

/** `success` | `failure` | `pending` | `absent` for the proof context of a combined-status payload. */
export function proofState(combined, context = CONTEXT) {
  const status = (combined?.statuses || []).find((s) => s.context === context);
  if (!status) return 'absent';
  if (status.state === 'success') return 'success';
  if (status.state === 'pending') return 'pending';
  return 'failure';
}

export const missingMessage = (sha) => `Aucune preuve locale : lancer \`npm run verify\` sur ${sha}`;

/**
 * Waits for the proof. Resolves `{ ok, message }`; never throws on a failed fetch (a transient API error is retried until the timeout).
 * @param {{ sha: string, fetchStatus: () => Promise<object>, sleep: (ms: number) => Promise<void>, now: () => number }} deps
 */
export async function waitForProof({ sha, fetchStatus, sleep, now, intervalMs = POLL_INTERVAL_MS, timeoutMs = POLL_TIMEOUT_MS }) {
  const deadline = now() + timeoutMs;
  for (;;) {
    let state = 'absent';
    try { state = proofState(await fetchStatus()); } catch { /* retried until the deadline */ }
    if (state === 'success') return { ok: true, message: `${CONTEXT} is green on ${sha}` };
    if (state === 'failure') return { ok: false, message: `${CONTEXT} is red on ${sha}: fix, then run \`npm run verify\` again` };
    if (now() + intervalMs > deadline) return { ok: false, message: missingMessage(sha) };
    await sleep(intervalMs);
  }
}

async function main() {
  const sha = process.argv[2];
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
  if (!sha || !token || !repo) { console.error('usage: GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo check-local-proof.mjs <sha>'); return 2; }
  const fetchStatus = async () => {
    const res = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/status`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    return res.json();
  };
  const { ok, message } = await waitForProof({ sha, fetchStatus, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now });
  (ok ? console.log : console.error)(ok ? message : `::error::${message}`);
  return ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code));
