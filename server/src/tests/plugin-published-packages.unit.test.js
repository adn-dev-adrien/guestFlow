// specs/plugins/plugin-repositories.md rule 11 — the GuestFlow release ships the published bytes of a published
// `id@version`; an index it cannot verify stops the build.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { signIndex } = require('../plugins/registryClient');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (file) => import(pathToFileURL(path.join(ROOT, 'scripts', file)).href);
const URL_OF = 'https://github.com/adn-dev-adrien/guestFlow/releases/download/plugin-demo-v1.0.0/demo-1.0.0.tgz';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function packageOf(extra) {
  const { reproducibleTgz } = await load('build-plugin-packages.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-pkg-'));
  const stage = path.join(dir, 'demo');
  fs.mkdirSync(path.join(stage, 'server'), { recursive: true });
  fs.mkdirSync(path.join(stage, 'client'));
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ id: 'demo', version: '1.0.0', ...extra }));
  fs.writeFileSync(path.join(stage, 'server', 'index.js'), '1');
  fs.writeFileSync(path.join(stage, 'client', 'index.js'), '1');
  const bytes = reproducibleTgz(stage, ['manifest.json', 'server', 'client']);
  fs.writeFileSync(path.join(dir, 'demo-1.0.0.tgz'), bytes);
  return { dir, stage, bytes, built: { id: 'demo', version: '1.0.0', file: 'demo-1.0.0.tgz', sha256: sha(bytes) } };
}

test('rule 11: the published archive and its unpacked folder replace the rebuilt ones', async () => {
  const { shipPublished } = await load('build-plugin-packages.mjs');
  const rebuilt = await packageOf({ contentHash: 'h', sdk: 'rebuilt' });
  const published = await packageOf({ contentHash: 'h', sdk: 'published' });
  const entry = { url: URL_OF, size: published.bytes.length, sha256: sha(published.bytes), manifest: { contentHash: 'h' } };
  const fetchImpl = async () => new Response(published.bytes);
  const out = await shipPublished(rebuilt.built, rebuilt.dir, entry, { fetchImpl });
  assert.equal(out.sha256, sha(published.bytes));
  assert.deepEqual(fs.readFileSync(path.join(rebuilt.dir, 'demo-1.0.0.tgz')), published.bytes);
  assert.equal(JSON.parse(fs.readFileSync(path.join(rebuilt.stage, 'manifest.json'))).sdk, 'published');
});

test('rule 11: a version never published is shipped as built', async () => {
  const { shipPublished } = await load('build-plugin-packages.mjs');
  const rebuilt = await packageOf({ contentHash: 'h' });
  assert.equal(await shipPublished(rebuilt.built, rebuilt.dir, undefined), rebuilt.built);
});

test('rule 11: sources changed without a new version, an asset that differs, or a foreign address stop the build', async () => {
  const { shipPublished } = await load('build-plugin-packages.mjs');
  const rebuilt = await packageOf({ contentHash: 'new' });
  const entry = { url: URL_OF, size: 3, sha256: sha('abc'), manifest: { contentHash: 'old' } };
  const fetchImpl = async () => new Response('abd');
  await assert.rejects(shipPublished(rebuilt.built, rebuilt.dir, entry, { fetchImpl }), /without a new version/);
  const same = { ...entry, manifest: { contentHash: 'new' } };
  await assert.rejects(shipPublished(rebuilt.built, rebuilt.dir, same, { fetchImpl }), /does not match the index/);
  await assert.rejects(shipPublished(rebuilt.built, rebuilt.dir, { ...same, url: 'https://evil.test/a.tgz' }, { fetchImpl }), /no allowed package address/);
  assert.deepEqual(fs.readFileSync(path.join(rebuilt.dir, 'demo-1.0.0.tgz')), rebuilt.bytes);
});

test('rule 11: no key or no index is no registry; an index that cannot be read or verified throws', async () => {
  const { fetchPublishedIndex } = await load('lib/pluginRegistry.mjs');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  // date-literal-ok: the clock is injected, nothing compares it with today
  const text = JSON.stringify({ generatedAt: '2026-12-29T00:00:00Z', plugins: { demo: [] } });
  const serve = (files) => async (url) => {
    const name = url.split('/').at(-1);
    return name in files ? new Response(files[name]) : new Response('', { status: 404 });
  };
  const read = (files, publicKeyB64 = key) => fetchPublishedIndex({ publicKey: publicKeyB64, fetchImpl: serve(files) });
  assert.equal(await fetchPublishedIndex({ publicKey: null, fetchImpl: () => assert.fail('nothing to fetch') }), null);
  assert.equal(await read({}), null);
  assert.deepEqual(await read({ 'index.json': text, 'index.json.sig': signIndex(text, privateKey) }), { demo: [] });
  await assert.rejects(read({ 'index.json': text }), /cannot be read/);
  await assert.rejects(read({ 'index.json': `${text} `, 'index.json.sig': signIndex(text, privateKey) }), /does not verify/);
  await assert.rejects(fetchPublishedIndex({ publicKey: key, fetchImpl: async () => new Response('', { status: 500 }) }), /cannot be read/);
});

test('rule 11: a version that has its tag but no entry (withdrawn, or no index) stops the release', async () => {
  const { publishedEntry } = await load('lib/pluginRegistry.mjs');
  const tags = ['plugin-demo-v1.0.0'];
  const entry = { version: '1.0.0' };
  assert.equal(publishedEntry({ demo: [entry] }, 'demo', '1.0.0', tags), entry);
  assert.equal(publishedEntry({}, 'demo', '1.0.1', tags), undefined);
  assert.equal(publishedEntry(null, 'demo', '1.0.1', tags), undefined);
  assert.throws(() => publishedEntry({}, 'demo', '1.0.0', tags), /does not list it/);
  assert.throws(() => publishedEntry(null, 'demo', '1.0.0', tags), /does not list it/);
});

test('rule 11: a locked plugin ships only the published package its lock entry names', async () => {
  const { publishedEntry } = await load('lib/pluginRegistry.mjs');
  const entry = { version: '1.0.0', sha256: 'a' };
  assert.equal(publishedEntry({ demo: [entry] }, 'demo', '1.0.0', [], { sha256: 'a' }), entry);
  assert.throws(() => publishedEntry({ demo: [entry] }, 'demo', '1.0.0', [], { sha256: 'b' }), /the index lists a/);
  assert.throws(() => publishedEntry(null, 'demo', '1.0.0', [], { sha256: 'a' }), /does not list it/);
});
