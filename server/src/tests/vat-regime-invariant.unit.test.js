// specs/accounting/vat-optional-mode.md rule 23 — a VAT-registered install sees no difference. On the Solio-shaped fixture, a quote, a fiche payload,
// one month of the accounting journal and the finance summary give the same TOTALS (amount, VAT, tourist tax, balance) with the VAT regime declared
// (`vat_periods`, the stays pointing at it) and with it absent (the install before the regime existed). The figures are compared by name, never as bytes.
// specs/tech/test-suite-diet.md rule 13 — replaces the byte-for-byte golden suite: totals only.

process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const test = require('node:test');
const { skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const { buildVatGoldenDb } = require('./vatRegimeGoldenFixture');
const { capture } = require('./vatRegimeGoldenCapture');

const db = buildVatGoldenDb();

const QUOTE_TOTALS = ['totalPrice', 'finalPrice', 'depositAmount', 'balanceAmount', 'totalVatAmount', 'accommodationVatAmount', 'optionsVatAmount', 'resourcesVatAmount', 'touristTaxTotal'];
const FICHE_TOTALS = ['finalPrice', 'depositAmount', 'balanceAmount', 'complementAmount', 'totalVatAmount', 'touristTaxTotal'];
const SUMMARY_TOTALS = ['revenueTotal', 'revenueTotalHt', 'totalCollected', 'totalCollectedHt', 'yearTotal', 'yearTotalHt', 'internalCashTotal'];

const pick = (source, names) => Object.fromEntries(names.map((name) => [name, source?.[name] ?? null]));
// A journal row ends in its debit and credit: columns 7 and 8 (account, label, then the figures).
const journalFigures = (rows) => rows.map((row) => [row[6], row[7], row[8]]); // account, debit, credit

/** The named totals of the artefacts the rule names, from one capture. */
function totalsOf(captured) {
  const parse = (key) => JSON.parse(captured[key]);
  const out = {};
  for (const key of Object.keys(captured)) {
    if (key.startsWith('quote/')) out[key] = pick(parse(key), QUOTE_TOTALS);
    else if (key.startsWith('fiche/')) {
      const fiche = parse(key);
      out[key] = { ...pick(fiche.storedSummary, FICHE_TOTALS), collectedTtc: fiche.collectedTtc ?? null };
    } else if (key.startsWith('csv/')) out[key] = journalFigures(parse(key).rows);
    else if (key.startsWith('finance/summary/')) out[key] = pick(parse(key), SUMMARY_TOTALS);
  }
  return out;
}

test('rule 23: the totals of a quote, a fiche, the journal and the finance summary are the same with the VAT regime declared and absent', { skip: skipWithout(['accounting-export']) }, async () => {
  const declared = totalsOf(await capture(db));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vat_periods').get().n > 0, true, 'the fixture declares a regime');

  // The install before the regime: no period, no stay pointing at one (the resolver falls back to the settings' rate). Put back afterwards for the other tests.
  const stays = db.prepare('SELECT id, vatPeriodId FROM reservations WHERE vatPeriodId IS NOT NULL').all();
  const periods = db.prepare('SELECT * FROM vat_periods').all();
  db.exec('UPDATE reservations SET vatPeriodId = NULL');
  db.exec('DELETE FROM vat_periods');
  let absent;
  try {
    absent = totalsOf(await capture(db));
  } finally {
    for (const period of periods) {
      db.prepare(`INSERT INTO vat_periods (${Object.keys(period).join(', ')}) VALUES (${Object.keys(period).map((c) => `@${c}`).join(', ')})`).run(period);
    }
    for (const stay of stays) db.prepare('UPDATE reservations SET vatPeriodId = ? WHERE id = ?').run(stay.vatPeriodId, stay.id);
  }

  assert.deepEqual(Object.keys(absent).sort(), Object.keys(declared).sort());
  for (const key of Object.keys(declared)) assert.deepEqual(absent[key], declared[key], key);
});

test('rule 23: the compared totals are real figures on every family and no artefact answers an error', { skip: skipWithout(['accounting-export']) }, async () => {
  const captured = await capture(db);
  const errors = Object.entries(captured).filter(([, value]) => value.startsWith('ERROR'));
  assert.deepEqual(errors, []);
  const totals = totalsOf(captured);
  const family = (prefix) => Object.entries(totals).filter(([key]) => key.startsWith(prefix));
  assert.ok(family('quote/').length >= 10);
  assert.ok(family('quote/').some(([, t]) => t.finalPrice > 0 && t.totalVatAmount > 0 && t.touristTaxTotal > 0));
  assert.ok(family('fiche/').some(([, t]) => t.finalPrice > 0 && t.collectedTtc > 0));
  assert.ok(family('csv/').filter(([, rows]) => rows.length > 0).length >= 5, 'journal months with entries');
  assert.ok(family('finance/summary/').some(([, t]) => t.yearTotal > 0 && t.yearTotalHt > 0 && t.yearTotalHt < t.yearTotal));
});

// specs/accounting/vat-optional-mode.md rule 44 — the franchise follow-up is invisible to a VAT-registered install.
test('rule 44: the settings payload only adds an absent follow-up to the VAT block', async () => {
  const { getSettings } = require('../domains/settings/controllers/settingsController');
  const res = { body: null, json(b) { this.body = b; return this; } };
  await getSettings({ user: { id: 1 } }, res);
  const { franchise, ...rest } = res.body.vat;
  assert.deepEqual(rest, { regime: 'subject', rate: 10, legalMention: null });
  assert.deepEqual(franchise, { applies: false, threshold: null, setAt: null });
});

test('rule 44: the home attention payload does not even declare the franchise subject', async () => {
  const { coreAttentionSources } = require('../domains/dashboard/routes/dashboard');
  const { buildController } = require('../domains/dashboard/controllers/dashboardAttentionController');
  const source = coreAttentionSources().find((s) => s.key === 'vat-franchise');
  assert.equal(source.skip({}), true);
  const controller = buildController({ coreSources: () => [source], pluginSources: () => [] });
  const res = { body: null, json(b) { this.body = b; return this; } };
  await controller.attention({}, res);
  assert.deepEqual(res.body, { pinned: [], items: [], total: 0, unavailable: [], unavailableLabel: '', declared: [] });
  const finance = require('../domains/finance/models/vatFranchiseModel');
  assert.deepEqual(finance.getFollowUp(), { applies: false });
});
