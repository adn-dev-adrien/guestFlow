const test = require('node:test');
const assert = require('node:assert/strict');

const settingsModel = require('../domains/settings/models/settingsModel');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');
const { testDb, settings } = require('./testDb');

// accounting-platform-commission-and-no-deposit.md §3.7 (17b) + §7.1. The commission and
// cancellation-indemnity rates (and their accounts) moved to the accounting-export plugin's settings
// (specs/plugins/plugins-phase-2-hosts.md rule 19): the core settings model no longer reads or writes them,
// and their app_settings columns stay in place, unread. The plugin's tests cover the new store.

function freshModel() {
  const db = testDb();
  settings(db);
  return { model: settingsModel.create(db), db };
}

test('the core settings model no longer reads the accounting rates and accounts', () => {
  const { model } = freshModel();
  const row = model.read();
  assert.equal('vatRateCommission' in row, false);
  assert.equal('defaultCommissionAccountNumber' in row, false);
  assert.equal(row.vatRate, 10);
});

test('the core settings model no longer writes them; GET /settings does not carry them', () => {
  const { model, db } = freshModel();
  model.upsert({ vatRate: 5.5, vatRateCommission: 19.6, defaultCommissionAccountNumber: '62260001' });
  const stored = db.prepare('SELECT vatRateCommission, defaultCommissionAccountNumber FROM app_settings WHERE id = 1').get();
  assert.equal(stored.vatRateCommission, 20, 'the old column keeps its value, unread');
  assert.equal(stored.defaultCommissionAccountNumber, '622600');
  const shaped = shapeResponse(model.read());
  assert.equal(shaped.vat.rate, 5.5);
  assert.equal('rateCommission' in shaped.vat, false);
  assert.equal('rateCancellationCompensation' in shaped.vat, false);
});
