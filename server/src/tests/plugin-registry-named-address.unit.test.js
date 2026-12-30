// specs/plugins/plugin-repositories.md rule 1b — an index entry may name its package's address: an asset of a release of an
// adn-dev-adrien repository, reached through GitHub's one redirect to a storage host.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createRegistryClient, parseIndex, signIndex } = require('../plugins/registryClient');
const { download, isNamedPackageAddress } = require('../plugins/packageStore');

const NAMED = 'https://github.com/adn-dev-adrien/guestFlow/releases/download/plugin-linen-v1.0.1/linen-1.0.1.tgz';
const STORAGE = 'https://release-assets.githubusercontent.com/x/linen?sig=1';
const manifest = { id: 'linen', name: 'Linge', version: '1.0.1', description: 'd', icon: 'i', group: 'sales-channels', surfaces: ['s'], requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0' };
const entry = (extra = {}) => ({ version: '1.0.1', sha256: 'a'.repeat(64), size: 3, manifest, ...extra });
// date-literal-ok: the clock is injected, nothing compares it with today
const index = (e) => JSON.stringify({ generatedAt: '2026-12-29T00:00:00Z', plugins: { linen: [e] } });

const redirect = (location, status = 302) => new Response(null, { status, headers: location ? { location } : {} });
const recorder = (...responses) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init.redirect]);
    const res = responses.shift();
    if (res.status === 302 && init.redirect === 'error') throw new TypeError('unexpected redirect');
    return res;
  };
  return { calls, fetchImpl };
};

test('rule 1b: only a release asset of an adn-dev-adrien repository is a named address', () => {
  assert.equal(isNamedPackageAddress(NAMED), true);
  for (const url of [
    NAMED.replace('https:', 'http:'),
    NAMED.replace('adn-dev-adrien', 'someone'),
    NAMED.replace('github.com', 'github.com.evil.test'),
    NAMED.replace('github.com', 'github.com:8443'),
    NAMED.replace('//github.com', '//u:p@github.com'),
    `${NAMED}?x=1`,
    NAMED.replace('plugin-linen-v1.0.1', '..'),
    NAMED.replace('.tgz', '.zip'),
    null,
    42,
  ]) assert.equal(isNamedPackageAddress(url), false, String(url));
});

test('rule 1b: an entry with a foreign address is dropped; without one it reads as before', () => {
  assert.equal(parseIndex(index(entry({ url: NAMED }))).linen[0].url, NAMED);
  assert.equal('url' in parseIndex(index(entry())).linen[0], false);
  assert.deepEqual(parseIndex(index(entry({ url: 'https://evil.test/linen.tgz' }))), {});
  assert.deepEqual(parseIndex(index(entry({ url: null }))), {});
});

test('rule 1b: the instance downloads from the address the entry names', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const text = index(entry({ url: NAMED }));
  const client = createRegistryClient({
    url: 'https://r.example/v1',
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    log: { warn() {}, error() {} },
    // date-literal-ok: the clock is injected, nothing compares it with today
    now: () => new Date('2026-12-29T01:00:00Z'),
    fetchImpl: async (url) => new Response(url.endsWith('.sig') ? signIndex(text, privateKey) : text),
  });
  await client.refresh();
  assert.equal(client.packageUrl('linen', '1.0.1'), NAMED);
  assert.equal(client.packageUrl('linen', '1.0.0'), 'https://r.example/v1/packages/linen-1.0.0.tgz');
});

test('rule 1b: one redirect to githubusercontent.com is followed', async () => {
  const { calls, fetchImpl } = recorder(redirect(STORAGE), new Response('abc'));
  assert.equal(String(await download(NAMED, { fetchImpl })), 'abc');
  assert.deepEqual(calls, [[NAMED, 'manual'], [STORAGE, 'error']]);
});

test('rule 1b: a redirect elsewhere, over http, with credentials or a port, or without a target is refused', async () => {
  for (const location of [
    'https://evil.test/x', 'https://githubusercontent.com.evil.test/x', 'https://evilgithubusercontent.com/x',
    'http://objects.githubusercontent.com/x', 'https://u:p@objects.githubusercontent.com/x', 'https://objects.githubusercontent.com:8443/x', null,
  ]) {
    const { calls, fetchImpl } = recorder(redirect(location));
    await assert.rejects(download(NAMED, { fetchImpl }), /DOWNLOAD_FAILED:forbidden redirect/, String(location));
    assert.equal(calls.length, 1);
  }
});

test('rule 1b: a second redirect is refused', async () => {
  const { fetchImpl } = recorder(redirect(STORAGE), redirect(STORAGE));
  await assert.rejects(download(NAMED, { fetchImpl }), /DOWNLOAD_FAILED:unexpected redirect/);
});

test('rule 1b: any other address follows no redirect, as before', async () => {
  const { calls, fetchImpl } = recorder(redirect(STORAGE));
  await assert.rejects(download('https://r.example/v1/packages/linen-1.0.1.tgz', { fetchImpl }), /DOWNLOAD_FAILED/);
  assert.equal(calls[0][1], 'error');
});
