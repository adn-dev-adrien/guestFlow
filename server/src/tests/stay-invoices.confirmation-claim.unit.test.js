// specs/accounting/stay-invoices.md rule 12 — the confirmation claims the invoice of its payment only once it really left: the plugin answers `{ files, commit }`, the core commits after the send.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { registry } = require('../domains/settings/ports/pluginHost');
const { confirmationAttachments } = require('../domains/reservations/utils/confirmationInvoice');

function withPlugins(records, fn) {
  const all = registry.all;
  const isLive = registry.isLive;
  registry.all = () => records;
  registry.isLive = () => true;
  return Promise.resolve(fn()).finally(() => { registry.all = all; registry.isLive = isLive; });
}

test('the files of every live plugin are joined, and commit() claims each of them; a plugin that fails costs nothing', () => {
  const claimed = [];
  const file = (name) => ({ filename: name, content: Buffer.from('x'), contentType: 'application/pdf' });
  return withPlugins([
    { id: 'a', confirmationAttachments: async () => ({ files: [file('a.pdf')], commit: () => claimed.push('a') }) },
    { id: 'b', confirmationAttachments: async () => { throw new Error('down'); } },
    { id: 'c', confirmationAttachments: async () => ({ files: [], commit: () => claimed.push('c') }) },
    { id: 'd' },
  ], async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const { files, commit } = await confirmationAttachments(10);
      assert.deepEqual(files.map((f) => f.filename), ['a.pdf']);
      assert.deepEqual(claimed, [], 'nothing is claimed before the mail left');
      commit();
      assert.deepEqual(claimed, ['a', 'c']);
    } finally {
      console.error = quiet;
    }
  });
});
