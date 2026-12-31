// specs/hosting/self-update-and-releases.md rule 51 — GUESTFLOW_DISABLE_OUTBOUND=1 under NODE_ENV=test skips the
// release check, so an E2E server never reads the GitHub releases API; anywhere else the flag is ignored.
const test = require('node:test');
const assert = require('node:assert/strict');

const { runVersionCheck } = require('../domains/settings/controllers/systemController');

const fakeModel = () => {
  const writes = [];
  return {
    writes,
    readState: () => ({}),
    writeState: (s) => writes.push(s),
    recordCheck: (feed) => writes.push(feed),
  };
};

test('rule 51: with outbound disabled the release check calls no one and writes nothing', async () => {
  const calls = [];
  const model = fakeModel();
  const out = await runVersionCheck({
    model,
    env: { GUESTFLOW_DISABLE_OUTBOUND: '1', NODE_ENV: 'test' },
    fetchImpl: async (url) => { calls.push(String(url)); return { ok: false, status: 503 }; },
  });
  assert.equal(out, null);
  assert.deepEqual(calls, []);
  assert.deepEqual(model.writes, []);
});

test('rule 51: without the flag the same check does read the releases API', async () => {
  const calls = [];
  await runVersionCheck({
    model: fakeModel(),
    env: {},
    fetchImpl: async (url) => { calls.push(String(url)); return { ok: false, status: 503 }; },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/api\.github\.com\//);
});

for (const NODE_ENV of ['production', undefined]) {
  test(`rule 51: the flag is ignored under NODE_ENV=${NODE_ENV} — the check still reads the releases API`, async () => {
    const calls = [];
    const env = { GUESTFLOW_DISABLE_OUTBOUND: '1' };
    if (NODE_ENV) env.NODE_ENV = NODE_ENV;
    await runVersionCheck({
      model: fakeModel(),
      env,
      fetchImpl: async (url) => { calls.push(String(url)); return { ok: false, status: 503 }; },
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^https:\/\/api\.github\.com\//);
  });
}
