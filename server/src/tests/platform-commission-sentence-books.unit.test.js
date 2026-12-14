// specs/platforms/platform-host-statement-and-commission-vat.md rule 28 (loop r1 C13, 2026-11-28): the sentence tells what the
// journal books — « Sans TVA » sales regime = a plain cost, « lignes d'autoliquidation » off = no self-assessed amount.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay } = require('./ledgerFixture');
const { commissionBookingSentence } = require('../domains/finance/utils/commissionBooking');

const eu = { commissionVatRegime: 'eu_reverse_charge', commissionAccountNumber: '62260300' };
const fr = { commissionVatRegime: 'fr_vat', commissionAccountNumber: '62260500' };
const sentence = (row, stay) => commissionBookingSentence({ db, platformRow: row, commission: 100, live: true, stay }).replace(/\s/g, ' ');

test('EU platform: the self-assessed amount is told, and dropped when the export leaves those lines out', () => {
  assert.match(sentence(eu), /autoliquidée 20,00 €/);
  db.prepare("INSERT OR REPLACE INTO plugin_settings (plugin_id, key, value) VALUES ('accounting-export', 'reverseChargeLines', '0')").run();
  try {
    assert.doesNotMatch(sentence(eu), /autoliquidée 20/);
    assert.match(sentence(eu), /^100,00 € · UE/);
  } finally {
    db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export' AND key = 'reverseChargeLines'").run();
  }
});

test('a stay under the « Sans TVA » sales regime books its commission as a plain cost whatever the platform row says', () => {
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  assert.match(sentence(fr, stay), /TVA déductible/);
  db.prepare("INSERT INTO vat_periods (regime, rate, legalMention, basis) VALUES ('not_subject', 0, 'art_293_b', 'all')").run();
  const franchise = db.prepare('SELECT * FROM reservations WHERE id = ?').get(createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 }));
  assert.match(sentence(fr, franchise), /sans TVA/);
  assert.match(sentence(eu, franchise), /sans TVA/);
});

test('rule 30 — the sentence of a month already booked keeps the regime in force then, after a later switch to « UE »', () => {
  const periods = { platforms: { 77: [{ from: '0000-00', regime: 'fr_vat', account: '62260500' }, { from: '2026-09', regime: 'eu_reverse_charge', account: '62260300' }] }, defaults: [] };
  db.prepare("INSERT OR REPLACE INTO plugin_settings (plugin_id, key, value) VALUES ('accounting-export', 'commissionPeriods', ?)").run(JSON.stringify(periods));
  try {
    const live = { id: 77, ...eu };
    assert.match(sentence(live, { balancePaidDate: '2026-06-10' }), /TVA déductible · compte 62260500/); // date-literal-ok: a fixed past month, the periods are compared month to month
    assert.match(sentence(live, { balancePaidDate: '2026-09-10' }), /autoliquidée 20,00 € · compte 62260300/); // date-literal-ok: a fixed past month, the periods are compared month to month
    assert.match(sentence(live, null), /autoliquidée/);
  } finally {
    db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export' AND key = 'commissionPeriods'").run();
  }
});
