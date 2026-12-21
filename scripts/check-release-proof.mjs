#!/usr/bin/env node
/**
 * The release reads the full local proof instead of replaying the suites (specs/tech/ci-lite-local-proof.md rule 23).
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/check-release-proof.mjs <tagged sha>
 *
 * Green when the tagged commit carries `local/verify` in success whose description says `e2e full` (`npm run verify -- --full-e2e`), or when the
 * head of the pull request that produced it does and both commits hold the same tree (a squash merge of an up-to-date branch: the code is the one
 * the Mac proved). The decision is pure and exported; the CLI only does I/O.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTEXT = 'local/verify';

/** The description `npm run verify` posts says `e2e full` only for `--full-e2e`. */
export function fullProof(combined) {
  const status = (combined?.statuses || []).find((s) => s.context === CONTEXT);
  if (!status) return { ok: false, why: 'aucun statut local/verify' };
  if (status.state !== 'success') return { ok: false, why: `local/verify est ${status.state}` };
  if (!/\be2e full\b/.test(status.description || '')) return { ok: false, why: `local/verify est vert mais sans « e2e full » (« ${status.description || ''} »)` };
  return { ok: true, why: status.description };
}

/**
 * @param {{ sha: string, tree: string, combined: object }} tagged
 * @param {{ sha: string, tree: string, combined: object }[]} heads  heads of the pull requests that contain the tagged commit
 */
export function releaseProofDecision({ tagged, heads = [] }) {
  const own = fullProof(tagged.combined);
  if (own.ok) return { ok: true, message: `preuve complète sur le commit tagué ${tagged.sha} : ${own.why}` };
  const verdict = (tagged.combined?.statuses || []).find((s) => s.context === CONTEXT)?.state;
  // A verdict on the released commit itself outranks an earlier one on its pull request.
  const overruled = verdict && verdict !== 'success';
  const same = heads.filter((h) => h.tree === tagged.tree);
  const via = !overruled && same.find((h) => fullProof(h.combined).ok);
  if (via) return { ok: true, message: `preuve complète sur la tête ${via.sha} de la pull request, même arbre que ${tagged.sha} : ${fullProof(via.combined).why}` };
  const seen = [`${tagged.sha.slice(0, 9)} : ${own.why}`, ...same.map((h) => `${h.sha.slice(0, 9)} (même arbre) : ${fullProof(h.combined).why}`)];
  if (heads.length > same.length) seen.push(`${heads.length - same.length} pull request(s) à l'arbre différent, ignorée(s)`);
  return { ok: false, message: `Pas de preuve locale complète pour ${tagged.sha} (${seen.join(' ; ')}). Lancer \`npm run verify -- --full-e2e\` sur le commit tagué, puis relancer ce run.` };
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
  if (!fullProof(tagged.combined).ok) {
    for (const pr of await get(`commits/${sha}/pulls`)) if (pr.merged_at && pr.head?.sha) heads.push(await read(pr.head.sha));
  }
  const { ok, message } = releaseProofDecision({ tagged, heads });
  (ok ? console.log : console.error)(ok ? message : `::error::${message}`);
  return ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code), (err) => { console.error(`::error::${err.message}`); process.exit(1); });
