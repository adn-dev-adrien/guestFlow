// specs/accounting/finance-data-checks.md rule 25 (D-L2-7, devis-extras-parity-and-price-lock rule 23): the panel lists every devis not stored as direct (the boot migration leaves none).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const dataChecks = require('../domains/finance/models/financeDataChecksModel');

const { db, inDays } = f;
f.seed();

test('D-L2-7 — a devis stored on another channel is listed by the « devis-channel » check, and leaves it once normalized', () => {
  const none = dataChecks.getDataChecks().data.checks.find((c) => c.key === 'devis-channel');
  assert.equal(none.count, 0);
  const id = devisModel.create(f.stayBody({ startDate: inDays(50), endDate: inDays(52) })).data.id;
  db.prepare("UPDATE reservations SET platform = 'Lodgify' WHERE id = ?").run(id);
  const listed = dataChecks.getDataChecks().data.checks.find((c) => c.key === 'devis-channel');
  assert.equal(listed.severity, 'check');
  assert.equal(listed.count, 1);
  assert.equal(listed.items[0].devisId, id);
  devisModel.normalizeLegacyChannels();
  assert.equal(dataChecks.getDataChecks().data.checks.find((c) => c.key === 'devis-channel').count, 0);
});
