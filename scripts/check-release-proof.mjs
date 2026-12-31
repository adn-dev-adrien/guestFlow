#!/usr/bin/env node
/**
 * The release reads the two local proofs instead of replaying the suites (specs/tech/ci-lite-local-proof.md rule 23,
 * specs/tech/e2e-repository.md rule 11).
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/check-release-proof.mjs <tagged sha>
 *
 * Green when each of `local/verify` (`npm run verify`) and `local/e2e` (`npm run release` in `guestflow-e2e`) is in success on the tagged commit,
 * or on the head of the pull request that produced it when both commits hold the same tree (a squash merge of an up-to-date branch: the code is
 * the one the Mac proved). The decision is pure and exported; the CLI only does I/O.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** status context → the command that publishes it. */
export const PROOFS = {
  'local/verify': '`npm run verify` dans GuestFlow',
  'local/e2e': '`npm run release` dans guestflow-e2e',
};

export function proofOf(combined, context) {
  const status = (combined?.statuses || []).find((s) => s.context === context);
  if (!status) return { ok: false, state: null, why: `aucun statut ${context}` };
  if (status.state !== 'success') return { ok: false, state: status.state, why: `${context} est ${status.state}` };
  return { ok: true, state: status.state, why: status.description || context };
}

export const provedBy = (combined) => Object.keys(PROOFS).every((context) => proofOf(combined, context).ok);

/** One proof → `{ ok, message }`. */
function proofDecision(context, tagged, heads) {
  const own = proofOf(tagged.combined, context);
  if (own.ok) return { ok: true, message: `${context} sur le commit tagué ${tagged.sha} : ${own.why}` };
  // A verdict on the released commit itself outranks an earlier one on its pull request.
  const same = heads.filter((h) => h.tree === tagged.tree);
  const via = !own.state && same.find((h) => proofOf(h.combined, context).ok);
  if (via) return { ok: true, message: `${context} sur la tête ${via.sha} de la pull request, même arbre que ${tagged.sha} : ${proofOf(via.combined, context).why}` };
  const seen = [`${tagged.sha.slice(0, 9)} : ${own.why}`, ...same.map((h) => `${h.sha.slice(0, 9)} (même arbre) : ${proofOf(h.combined, context).why}`)];
  if (heads.length > same.length) seen.push(`${heads.length - same.length} pull request(s) à l'arbre différent, ignorée(s)`);
  return { ok: false, message: `Pas de preuve ${context} pour ${tagged.sha} (${seen.join(' ; ')}). Lancer ${PROOFS[context]} sur le commit tagué, puis relancer ce run.` };
}

/**
 * @param {{ sha: string, tree: string, combined: object }} tagged
 * @param {{ sha: string, tree: string, combined: object }[]} heads  heads of the pull requests that contain the tagged commit
 */
export function releaseProofDecision({ tagged, heads = [] }) {
  const all = Object.keys(PROOFS).map((context) => proofDecision(context, tagged, heads));
  const red = all.filter((d) => !d.ok);
  return { ok: !red.length, message: (red.length ? red : all).map((d) => d.message).join(' | ') };
}

async function main() {
  const sha = process.argv[2];
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
  if (!sha || !token || !repo) { console.error('usage: GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo check-release-proof.mjs <sha>'); return 2; }
  const get = async (route) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${route}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!res.ok) throw new Error(`GitHub API ${res.status} on ${route}`);
    return res.json();
  };
  const read = async (commit) => ({ sha: commit, tree: (await get(`commits/${commit}`)).commit.tree.sha, combined: await get(`commits/${commit}/status`) });
  const tagged = await read(sha);
  const heads = [];
  if (!provedBy(tagged.combined)) {
    for (const pr of await get(`commits/${sha}/pulls`)) if (pr.merged_at && pr.head?.sha) heads.push(await read(pr.head.sha));
  }
  const { ok, message } = releaseProofDecision({ tagged, heads });
  (ok ? console.log : console.error)(ok ? message : `::error::${message}`);
  return ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code), (err) => { console.error(`::error::${err.message}`); process.exit(1); });
