// specs/reservations/domain-privatization.md rules 21bis, 21ter (Adrien, 2026-12-09) — the devis PDF of a composed stay prints no status above a
// property (« Occupé », « Choisi », « Bloqué seulement »), keeps « Appoint » on an extra bed, and folds a blocked-only property into the « Forfait
// privatisation » row without naming it: the rows still sum to the same total.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { generateDevisPdf } = require('../../../domains/devis/utils/devisPdf');
const { DISPLAY } = require('../pricing');
const { requirePlugins } = require('../../sdk/testing');

const FEE_ID = 77;
const feeLine = (extra = {}) => ({ optionId: FEE_ID, title: 'Forfait privatisation', quantity: 1, billedUnits: 2, unitPrice: 50, totalPrice: 100, ...extra });

async function rowsOf({ lines, options = [], manual = false }) {
  const events = [];
  const linesTotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const optionsTotal = options.reduce((sum, opt) => sum + (opt.offered ? 0 : opt.totalPrice), 0);
  const finalPrice = (manual ? 900 : linesTotal) + optionsTotal;
  const full = {
    id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: '2027-07-01', endDate: '2027-07-03', adults: 6, children: 0, babies: 0, // date-literal-ok — pure PDF builder
    totalPrice: linesTotal, finalPrice, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options, resources: [], nights: [],
    property: { id: 1, name: 'Estiva' }, __trace: (e) => events.push(e), ...(manual ? { customPrice: 900, manualPrice: 900 } : {}),
  };
  await generateDevisPdf(full, {}, { composition: { plugin: fx.ID, lines, subtotal: linesTotal, display: DISPLAY }, finalPrice, touristTaxTotal: 0 });
  return events.find((e) => e.event === 'summary');
}

const ESTIVA = { kind: 'property', propertyId: 1, label: 'Estiva', detail: '2 nuits', nights: 2, amount: 400, tag: 'Occupé', status: 'Occupé' };
const GRANJA_BLOCKED = { kind: 'property', propertyId: 2, label: 'Granja', detail: '2 nuits', nights: 2, amount: 300, tag: 'Bloqué seulement', status: 'Bloqué seulement', foldIntoOptionId: FEE_ID };
const BED = { kind: 'extraBed', propertyName: 'Estiva', label: 'Couchage d’appoint', nights: 2, amount: 40, tag: 'Appoint' };
const sum = (rows) => Math.round(rows.reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;

test('rule 21bis: no status badge above a property, « Appoint » kept on an extra bed', async () => {
  const summary = await rowsOf({ lines: [ESTIVA, { ...ESTIVA, propertyId: 2, label: 'Granja', tag: 'Choisi', status: 'Choisi' }, BED] });
  assert.deepEqual(summary.rows.map((r) => r.badgeText), ['', '', 'Appoint']);
});

test('rule 21ter: a blocked-only property is folded into the forfait row, unnamed, and the total does not move', async () => {
  const summary = await rowsOf({ lines: [ESTIVA, GRANJA_BLOCKED], options: [feeLine()] });
  assert.equal(summary.rows.some((r) => /Granja/.test(r.desc)), false);
  const fee = summary.rows.find((r) => /^Forfait privatisation/.test(r.desc));
  assert.equal(fee.desc, 'Forfait privatisation');
  assert.equal(fee.amount, 400);
  assert.equal(sum(summary.rows), 800);
  assert.equal(summary.total, 800);
});

test('rule 21ter: without a billed forfait on the fiche the blocked-only property stays an ordinary row', async () => {
  const none = await rowsOf({ lines: [ESTIVA, GRANJA_BLOCKED] });
  assert.ok(none.rows.some((r) => /^Granja/.test(r.desc)));
  assert.equal(sum(none.rows), 700);
  const offered = await rowsOf({ lines: [ESTIVA, GRANJA_BLOCKED], options: [feeLine({ offered: 1, totalPrice: 0, originalTotalPrice: 100 })] });
  assert.ok(offered.rows.some((r) => /^Granja/.test(r.desc)));
});

test('rule 21ter: under a negotiated price the designation no longer names the blocked-only property', async () => {
  const summary = await rowsOf({ lines: [ESTIVA, GRANJA_BLOCKED], options: [feeLine()], manual: true });
  const accommodation = summary.rows[0];
  assert.match(accommodation.desc, /Estiva/);
  assert.doesNotMatch(accommodation.desc, /Granja/);
  assert.equal(summary.rows.find((r) => /^Forfait privatisation/.test(r.desc)).amount, 100);
  assert.equal(sum(summary.rows), 1000);
});

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { ensureFeeOption } = require('../feeOption');
  test.before(() => fx.install());

  test('rule 21ter: a stored privatization with Granja blocked-only prints its price inside the forfait', async () => {
    const feeId = ensureFeeOption(fx.db);
    fx.db.prepare('UPDATE options SET price = 50 WHERE id = ?').run(feeId);
    const blocked = {
      adults: 6, children: 0, babies: 0,
      stayComposition: { plugin: fx.ID, properties: [{ propertyId: 1, occupied: true, adults: 6, children: 0, babies: 0 }, { propertyId: 2, occupied: false }], extraBeds: [] },
    };
    const id = devisModel.create(fx.body({ kind: 'devis', ...blocked, startDate: fx.inDays(400), endDate: fx.inDays(402) })).data.id;
    const full = devisModel.findById(id);
    const quote = devisModel.recomputeQuote(id);
    const granja = quote.composition.lines.find((line) => line.propertyId === 2);
    assert.equal(granja.foldIntoOptionId, feeId);
    assert.equal(quote.composition.lines.find((line) => line.propertyId === 1).foldIntoOptionId, undefined);
    const events = [];
    full.__trace = (e) => events.push(e);
    await generateDevisPdf(full, {}, quote);
    const summary = events.find((e) => e.event === 'summary');
    assert.equal(summary.rows.some((r) => /^Granja/.test(r.desc)), false);
    const feeRow = summary.rows.find((r) => /^Forfait privatisation/.test(r.desc));
    const storedFee = full.options.find((opt) => Number(opt.optionId) === feeId);
    assert.equal(feeRow.amount, Math.round((Number(storedFee.totalPrice) + granja.amount) * 100) / 100);
    assert.equal(sum(summary.rows), full.finalPrice);
  });
}
