/**
 * The published plugin registry (specs/plugins/plugin-repositories.md rules 1, 2): where it is, the key that signs it,
 * and how the tooling reads it. `index.json` and `index.json.sig` on the `plugin-registry` branch.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const REPOSITORY = 'adn-dev-adrien/guestFlow';
export const REGISTRY_BRANCH = 'plugin-registry';
export const REGISTRY_URL = `https://raw.githubusercontent.com/${REPOSITORY}/${REGISTRY_BRANCH}`;
// The public half of the registry's key (base64 DER SPKI); the private one stays on the owner's Mac.
export const REGISTRY_PUBLIC_KEY = 'MCowBQYDK2VwAyEAt9kw3NzBA73zvlRd6BwSAvtCT5iNyVVgj8Ga8cn/uNw=';

export const releaseTag = (id, version) => `plugin-${id}-v${version}`;

/** A verified index → its raw `plugins` map; throws when the signature or the JSON is not the registry's. */
export function readIndex(text, signature, publicKey) {
  const crypto = require('node:crypto');
  const { verifyIndex } = require('../../server/src/plugins/registryClient.js');
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (!verifyIndex(text, signature, key)) throw new Error('the registry index signature does not verify with the registry key');
  const doc = JSON.parse(text);
  if (!doc || typeof doc.plugins !== 'object' || !doc.plugins) throw new Error('the registry index lists no "plugins"');
  return doc.plugins;
}

/**
 * The published index over https. null when there is no registry (no key yet, or no `index.json`); an index that exists
 * and cannot be read or verified throws (rule 11: a release never guesses what is published).
 */
export async function fetchPublishedIndex({ publicKey = REGISTRY_PUBLIC_KEY, url = REGISTRY_URL, fetchImpl = fetch } = {}) {
  if (!publicKey) return null;
  const get = (name) => fetchImpl(`${url}/${name}`, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  const index = await get('index.json');
  if (index.status === 404) return null;
  const sig = await get('index.json.sig');
  if (!index.ok || !sig.ok) throw new Error(`the plugin registry cannot be read (HTTP ${index.status}/${sig.status})`);
  return readIndex(await index.text(), await sig.text(), publicKey);
}

/**
 * The entry a release ships for `id@version`; undefined when it was never published. A version that has its tag but no
 * entry was withdrawn, or the index is not the real one: rebuilding it would put it back in production.
 * `locked`: the plugin's entry in plugins.lock.json. With a SHA-256, its package must be published and be that one; without
 * one it was never published, so the release builds it, and an index that lists the version contradicts the lock.
 */
export function publishedEntry(plugins, id, version, tags, locked) {
  const entry = ((plugins || {})[id] || []).find((v) => v.version === version);
  if (!entry && tags.includes(releaseTag(id, version))) {
    throw new Error(`${id} ${version} was published (tag ${releaseTag(id, version)}) but the index does not list it: withdrawn, or the index is missing. `
      + `Give the plugin a new version (a versions.d/${id}--… fragment), or restore the ${REGISTRY_BRANCH} branch.`);
  }
  if (locked && !locked.sha256) {
    if (entry) throw new Error(`${id} ${version} is in the index but plugins.lock.json names no sha256: add ${entry.sha256} to its entry`);
    return undefined;
  }
  if (locked && entry?.sha256 !== locked.sha256) {
    throw new Error(`${id} ${version} is locked to the package ${locked.sha256}, ${entry ? `the index lists ${entry.sha256}` : 'the index does not list it'}`);
  }
  return entry;
}
