// specs/site/wordpress-connector-repository.md rule 3 — the signed index lists the connector under `connectors.wordpress`:
// read, refused when malformed (the plugins are served all the same), and handed over at each successful read.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRegistryClient, parseConnector, signIndex } = require('../plugins/registryClient');

const URL_OF = (v) => `https://github.com/adn-dev-adrien/guestflow-wordpress/releases/download/v${v}/guestflow-booking-${v}.zip`;
const entry = { version: '1.46.0', url: URL_OF('1.46.0'), sha256: 'a'.repeat(64), publishedAt: null, notes: [{ version: '1.46.0', lines: ['Une ligne.'] }] };
const plugin = { id: 'demo', name: 'Démo', version: '1.0.0', description: 'd', icon: 'i', group: 'sales-channels', surfaces: ['s'], requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0', changelog: { '1.0.0': ['x'] } };
const index = (wordpress) => JSON.stringify({
  generatedAt: new Date().toISOString(),
  plugins: { demo: [{ version: '1.0.0', sha256: 'b'.repeat(64), size: 1, manifest: plugin }] },
  ...(wordpress === undefined ? {} : { connectors: { wordpress } }),
});

test('rule 3: a well-formed entry is read; a malformed one or another address is ignored', () => {
  assert.deepEqual(parseConnector(index(entry)), entry);
  assert.equal(parseConnector(index()), null);
  for (const bad of [null, 'x', { ...entry, version: '1.46' }, { ...entry, sha256: 'x' }, { ...entry, notes: 'x' }, { ...entry, notes: [{ version: '1', lines: [1] }] },
    { ...entry, url: URL_OF('1.47.0') }, { ...entry, url: entry.url.replace('guestflow-wordpress', 'guestFlow') },
    { ...entry, url: entry.url.replace('adn-dev-adrien', 'someone') }, { ...entry, url: `${entry.url}.exe` }]) {
    assert.equal(parseConnector(index(bad)), null, JSON.stringify(bad));
  }
});

test('rule 3: each successful read hands the entry over, an unreachable index hands nothing, and the plugins are served beside a bad entry', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  let served = index(entry);
  let down = false;
  const seen = [];
  const client = createRegistryClient({
    url: 'https://registry.example.test', publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    log: { warn: () => {}, error: () => {} }, onConnector: (c) => seen.push(c),
    fetchImpl: async (target) => {
      if (down) throw new Error('down');
      return new Response(target.endsWith('.sig') ? signIndex(served, privateKey) : served);
    },
  });
  await client.refresh();
  assert.deepEqual(seen, [entry]);
  down = true;
  await client.refresh();
  assert.equal(seen.length, 1, 'the last one read stays');
  down = false;
  served = index({ ...entry, url: 'https://evil.example.test/a.zip' });
  await client.refresh();
  assert.deepEqual(seen.at(-1), null);
  assert.equal(client.versions('demo').length, 1);
});

test('rule 3: the plugin host keeps what the index lists beside the last release\'s connector', async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const updateState = require('../domains/settings/models/updateStateModel');
  const kept = t.mock.method(updateState, 'recordIndexConnector', () => {});
  const served = index(entry); // dated once: the signature is of these very bytes
  t.mock.method(globalThis, 'fetch', async (target) => new Response(String(target).endsWith('.sig') ? signIndex(served, privateKey) : served));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-host-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const host = require('../plugins/host').init({ dataDir, env: {
    GUESTFLOW_PLUGINS: 'sources', GUESTFLOW_REGISTRY_URL: 'https://registry.example.test',
    GUESTFLOW_REGISTRY_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  } });
  await host.registryClient.refresh();
  assert.deepEqual(kept.mock.calls.map((c) => c.arguments[0]), [entry]);
});
