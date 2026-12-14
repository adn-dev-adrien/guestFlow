// specs/platforms/platform-host-statement-and-commission-vat.md rule 16 (loop r1, C7, reading of 2026-11-28) — a « Code TVA » of the account
// plan can be emptied: the empty value is stored as « no code », not read back as the shipped default. An absent row still reads the default.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { buildRows, CSV_HEADERS } = require('../accountingExport');
const { PLAN_DEFAULTS } = require('../accountPlan');
const { createAccountSettings, declaredSettings, VAT_CODE_KEYS } = require('../settings');
const { create: createPlatformAccountsModel } = require('../platformAccountsModel');
const pluginSettings = require('../../../domains/settings/models/pluginSettingsModel');

function fresh() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE plugin_settings (plugin_id TEXT, key TEXT, value TEXT, updated_at TEXT, PRIMARY KEY (plugin_id, key))');
  return db;
}

// date-literal-ok: the journal rows are built from a fixed sale, nothing compares its date with today
const sale = {
  reservationId: 11, kind: 'balance', paidDate: '2025-10-17', client: { firstName: 'Claire', lastName: 'Notin' }, // date-literal-ok: never compared with today
  platform: 'direct', clientGrossAmount: null, finalPrice: 100, encaissementTtc: 100, taxTtc: 0, fraction: 1,
  buckets: [
    { name: 'accommodation', ht: 90.91, vat: 9.09, ratePercent: 10 },
    { name: 'resources', ht: 0, vat: 0, ratePercent: 20 },
  ],
};
const codeColumn = CSV_HEADERS.length - 1;

test('rule 16 — an absent row still reads every shipped code', () => {
  const read = createAccountSettings(fresh()).read();
  for (const key of VAT_CODE_KEYS) assert.equal(read[key], PLAN_DEFAULTS[key], key);
  assert.equal(read.vatCodeRate10, 'TI');
});

test('rule 16 — a code written empty reads empty, and only the code keys do', () => {
  const db = fresh();
  const settings = createAccountSettings(db);
  settings.write({ vatCodeRate10: '', vatCodeRate20: '', accommodationAccount: '' });
  const read = settings.read();
  assert.equal(read.vatCodeRate10, '');
  assert.equal(read.vatCodeRate20, '');
  assert.equal(read.vatCodeRate55, 'TR');
  assert.equal(read.accommodationAccount, PLAN_DEFAULTS.accommodationAccount, 'an account cannot be empty');
});

test('rule 16 — the plan save stores an empty code as « no code », the other keys still fall back', () => {
  const db = fresh();
  const model = createPlatformAccountsModel(db, { platforms: { listAll: () => [], update: () => {} } });
  const out = model.saveAll({ defaultAccount: '62260500', plan: { vatCodeRate10: '', vatCodeReverseCharge: ' ', accommodationAccount: '' } });
  assert.equal(out.ok, true);
  const byKey = Object.fromEntries(out.data.plan.map((p) => [p.key, p.value]));
  assert.equal(byKey.vatCodeRate10, '');
  assert.equal(byKey.vatCodeReverseCharge, '');
  assert.equal(byKey.vatCodeRate55, 'TR');
  assert.equal(byKey.accommodationAccount, PLAN_DEFAULTS.accommodationAccount);
});

test('rule 16 — the generic settings PUT keeps an empty code, and the generic GET shows it empty', () => {
  const db = fresh();
  const model = pluginSettings.buildModel(db);
  const declared = declaredSettings(db);
  const decl = declared.find((d) => d.key === 'vatCodeRate20');
  assert.equal(decl.validate(''), null);
  // What pluginsController does for a PUT of ''.
  model.set('accounting-export', 'vatCodeRate20', '');
  decl.afterSave('');
  assert.equal(createAccountSettings(db).read().vatCodeRate20, '');
  assert.equal(model.httpView('accounting-export', declared).vatCodeRate20, '');
  assert.equal(model.httpView('accounting-export', declared).vatCodeRate10, 'TI', 'a never-written code reads its default');
  // A non-empty value afterwards replaces it.
  model.set('accounting-export', 'vatCodeRate20', 'TX');
  decl.afterSave('TX');
  assert.equal(createAccountSettings(db).read().vatCodeRate20, 'TX');
  // The other keys keep deleting the row on an empty value.
  const account = declared.find((d) => d.key === 'accommodationAccount');
  assert.equal(account.afterSave, undefined);
});

test('rule 16 — an emptied code leaves the matching CSV lines without code, the others keep theirs', () => {
  const plan = { ...PLAN_DEFAULTS, vatCodeRate10: '' };
  const rows = buildRows([sale], plan);
  const codes = rows.map((r) => r[codeColumn]);
  assert.ok(codes.length > 0);
  assert.ok(codes.every((c) => c === ''), JSON.stringify(codes));
  const defaults = buildRows([sale], PLAN_DEFAULTS).map((r) => r[codeColumn]);
  assert.ok(defaults.includes('TI'));
});
