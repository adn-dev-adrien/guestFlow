// specs/plugins/sdk-mail-intake-base.md rule 18 — `GET /mailbox` carries the reason of the last pass (a skipped pass, a mailbox that cannot be read), cleared by a pass that read.
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const settingsModel = require('../domains/settings/models/settingsModel');
const mailboxReader = require('../plugins/sdk/mailboxReader');
const { createContext } = require('../plugins/sdk/createContext');
const { skipWithout } = require('../plugins/sdk/testing');
const { testDb } = require('./testDb');

const SETTINGS = { 'gites-de-france-intake': { giteNumbers: '{"1":"309700"}' }, 'airbnb-intake': { listings: '{"1":"1234567890123456789"}' }, 'abritel-intake': { listingNumbers: '{"1":"2577203"}' } };

for (const id of Object.keys(SETTINGS)) {
  test(`rule 18: ${id} — /mailbox says why the last pass read nothing`, { skip: skipWithout([id]) }, async () => {
    const db = testDb({ plugins: [id] });
    const originalSmtp = settingsModel.decryptedSmtpSettings;
    const originalRead = mailboxReader.readMailsFrom;
    let next = null;
    settingsModel.decryptedSmtpSettings = () => ({ host: 'smtp.example.com', user: 'u', password: 'p' });
    mailboxReader.readMailsFrom = async () => { if (next === 'throw') throw new Error('imap down'); return []; };
    try {
      const store = { ...SETTINGS[id] };
      const settings = { get: (pluginId, key) => (store[key] !== undefined ? store[key] : ''), set: (pluginId, key, value) => { store[key] = value; }, raw: () => '' };
      require(`../plugins/${id}`).register(createContext(id, { db, settingsModel: () => settings }));
      const router = registry.get(id).mounts.find((m) => !m.public).router;
      const route = (path, method) => router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack[0].handle;
      const run = (mode) => new Promise((resolve) => { next = mode; route('/run', 'post')({}, { json: resolve, status: () => ({ json: resolve }) }); });
      const mailbox = () => new Promise((resolve) => { route('/mailbox', 'get')({}, { json: resolve }); });
      await run('clear');
      assert.equal((await mailbox()).lastOutcome, '', 'a pass that read: nothing to warn about');
      await run('throw');
      assert.equal((await mailbox()).lastOutcome, 'Boîte illisible : imap down');
      await run('clear');
      assert.equal((await mailbox()).lastOutcome, '', 'a pass that reads clears it');
      const key = Object.keys(SETTINGS[id])[0];
      store[key] = '{}';
      const skipped = await run('clear');
      assert.ok(skipped.skipped);
      const after = await mailbox();
      assert.equal(after.lastOutcome, skipped.skipped);
      assert.ok(after.lastRunAt, 'the stamp stays (it paces the job)');
    } finally {
      settingsModel.decryptedSmtpSettings = originalSmtp;
      mailboxReader.readMailsFrom = originalRead;
      registry.discard(id);
    }
  });
}
