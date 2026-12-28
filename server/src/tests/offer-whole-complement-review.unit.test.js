/**
 * specs/sas/offer-whole-complement.md rules 9, 12 — review fixes on the fiche save: the last gesture wins whichever order it came in, and
 * the keys kept are the ones that still name a line. Same stay as offer-whole-complement.unit.test.js.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, controller, createStay, seed, mark } = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const { todayIso } = require('../shared/localDate');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const SAS = { skip: skipWithout(['sas']) };
const sasPlugin = () => optionalPlugin(() => require('../plugins/sas/controller'));
const sasAuditOf = () => optionalPlugin(() => require('../plugins/sas/sasAudit'));

const LINEN = 60;
const TODAY = todayIso();

seed();
db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (?, 'Linge de toilette', 'per_person', 8)").run(LINEN);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(LINEN);

function save(id, edit) {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true };
  edit(body);
  const result = controller.performUpdate(String(id), body, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
}
const rowOf = (id) => db.prepare('SELECT complementAmount, complementAmountOverride, complementOfferedGaps, complementAllocation, adults FROM reservations WHERE id = ?').get(id);
const allocated = (row) => { const a = JSON.parse(row.complementAllocation); return Math.round((a.accommodation + a.options + a.resources + a.tax) * 100) / 100; };

function stayRaised({ sold = false } = {}) {
  const id = createStay({ options: [{ optionId: LINEN, quantity: 2 }], selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  assert.equal(mark(id, { depositPaid: true, depositPaidDate: TODAY }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
  if (sold) db.prepare('UPDATE reservations SET touristTaxSoldAdults = 2, touristTaxSoldOccupants = 2 WHERE id = ?').run(id);
  save(id, (body) => { body.adults = 3; });
  // No sold party: a zero rate on the row leaves no whole number of adults to explain the tax gap (§3.5 rule 16).
  if (!sold) db.prepare('UPDATE reservations SET touristTaxRate = 0 WHERE id = ?').run(id);
  return id;
}

test('rule 12: a typed amount after an offered line keeps the typed amount, clears the keys, allocation follows', () => {
  const id = stayRaised();
  save(id, (b) => { b.complementOfferedGaps = [`gap:opt:${LINEN}`]; });
  assert.equal(rowOf(id).complementAmount, 78.6);
  save(id, (b) => { b.complementOfferedGaps = []; b.complementAmountOverride = 50; });
  const row = rowOf(id);
  assert.equal(row.complementAmountOverride, 50);
  assert.equal(row.complementAmount, 50);
  assert.equal(row.complementOfferedGaps, null);
  assert.equal(allocated(row), 50);
});

test('rule 12: offering a line after a typed amount clears the typed amount', () => {
  const id = stayRaised();
  save(id, (b) => { b.complementAmountOverride = 50; });
  assert.equal(rowOf(id).complementAmountOverride, 50);
  save(id, (b) => { b.complementOfferedGaps = [`gap:opt:${LINEN}`]; b.complementAmountOverride = null; });
  const row = rowOf(id);
  assert.equal(row.complementAmount, 78.6);
  assert.equal(row.complementOfferedGaps, '["gap:opt:60"]');
  assert.equal(allocated(row), 78.6);
});

test('rule 12: emptying the keys without typing bills the line back', () => {
  const id = stayRaised();
  save(id, (b) => { b.complementOfferedGaps = [`gap:opt:${LINEN}`]; });
  save(id, (b) => { b.complementOfferedGaps = []; b.complementAmountOverride = null; });
  const row = rowOf(id);
  assert.equal(row.complementAmount, 94.6);
  assert.equal(row.complementAmountOverride, null);
  assert.equal(row.complementOfferedGaps, null);
});

test('rule 9: keys that no longer name a line are dropped once the added people are removed', () => {
  const id = stayRaised({ sold: true });
  save(id, (b) => { b.complementOfferedGaps = [`gap:opt:${LINEN}`, 'gap:accommodation']; b.removeAddedGuests = true; });
  const row = rowOf(id);
  assert.equal(row.adults, 2);
  assert.equal(row.complementOfferedGaps, null);
  save(id, (b) => { b.adults = 3; });
  assert.equal(rowOf(id).complementAmount, 94.6);
});

test('the live quote of an offered line keeps the insurance price a plugin set (post-processors run on the re-quote)', async () => {
  const registry = require('../plugins/sdk/registry');
  const { createContext } = require('../plugins/sdk/createContext');
  const { liveQuote } = require('./ledgerFixture');
  db.prepare("INSERT INTO options (id, title, priceType, price, isCancellationInsurance) VALUES (70, 'Assurance annulation', 'per_night', 3, 1)").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 70)').run();
  registry.reset();
  registry.configure({ isActive: (pluginId) => pluginId === 'neat', allows: () => true });
  createContext('neat', {}).quotePostProcessor({
    id: 'neat', isReady: () => true, priceSync: () => ({ cancellationInsurancePrice: 99 }), priceLive: async () => ({ cancellationInsurancePrice: 99 }),
  });
  try {
    const id = stayRaised();
    const selectedOptions = [{ optionId: LINEN, quantity: 2 }, { optionId: 70, quantity: 1 }];
    const insurance = (q) => (q.optionLines || []).find((l) => Number(l.optionId) === 70);
    const plain = await liveQuote(id, { adults: 3, selectedOptions });
    assert.equal(insurance(plain).totalPrice, 99);
    const offered = await liveQuote(id, { adults: 3, selectedOptions, complementOfferedGaps: [`gap:opt:${LINEN}`] });
    assert.equal(insurance(offered).totalPrice, 99);
  } finally {
    registry.reset();
  }
});

test('rule 5: the age split of the sold party record decides which minors stay', () => {
  const { restoredPartyOf } = require('../domains/reservations/utils/addedGuestsOffer');
  const base = { touristTaxSoldAdults: 2, touristTaxSoldOccupants: 3, adults: 2, teens: 1, children: 1 };
  const split = JSON.stringify({ total: 3.6, adults: 2, occupants: 3, brut: null, teens: 0, children: 1 });
  const paid = restoredPartyOf({ ...base, touristTaxSoldParty: split });
  assert.deepEqual([paid.adults, paid.teens, paid.children], [2, 0, 1]);
  const guessed = restoredPartyOf({ ...base, touristTaxSoldParty: null });
  assert.deepEqual([guessed.adults, guessed.teens, guessed.children], [2, 1, 0], 'no split recorded: the heuristic');
});

test('the arrival SAS preview that removes the added people has no side effect; the commit does announce the save', () => {
  const bus = require('../plugins/sdk/eventBus');
  const payments = require('../domains/reservations/ports/payments');
  const emitted = [];
  const retired = [];
  const realEmit = bus.emit;
  const realRetire = payments.retireChangedInstallmentLinks;
  bus.emit = (name, payload) => { emitted.push([name, payload && payload.reservationId]); };
  payments.retireChangedInstallmentLinks = (reservationId) => { retired.push(reservationId); };
  try {
    const id = stayRaised({ sold: true });
    emitted.length = 0;
    retired.length = 0;
    const plan = model.planArrivalSas(id, { offeredGapKeys: [], removeAddedGuests: true });
    assert.ok(plan.arrivalComplementTotal < 94.6, 'the preview prices the stay without the added guest');
    assert.equal(db.prepare('SELECT adults FROM reservations WHERE id = ?').get(id).adults, 3, 'and writes nothing');
    assert.deepEqual(emitted.filter(([name]) => name === 'reservation.updated'), []);
    assert.deepEqual(retired, []);
    model.commitArrivalSas(id, { offeredGapKeys: [], removeAddedGuests: true });
    assert.equal(db.prepare('SELECT adults FROM reservations WHERE id = ?').get(id).adults, 2);
    assert.ok(emitted.some(([name, reservationId]) => name === 'reservation.updated' && reservationId === id));
    assert.deepEqual(retired, [id]);
  } finally {
    bus.emit = realEmit;
    payments.retireChangedInstallmentLinks = realRetire;
  }
});

// Rule 8 — a platform « Voyageurs ajoutés » line already offered before this version (extraGuestSurchargeOffered = 1) is the removal gesture now.
function stayWithOfferedPlatformGuests() {
  const id = stayRaised({ sold: true });
  db.prepare('UPDATE reservations SET extraGuestComplementSurcharge = 40, extraGuestComplementCount = 1, extraGuestSurchargeOffered = 1 WHERE id = ?').run(id);
  return id;
}

test('rule 8: the re-open seed reads the legacy offered platform line as the removal, plan and commit agree (arrival)', () => {
  const id = stayWithOfferedPlatformGuests();
  const seed = model.buildArrivalSeed(id).offeredKeys;
  assert.ok(seed.includes('guests:removed') && !seed.includes('extraGuests:0'));
  const line = (plan) => plan.lines.find((l) => l.key === 'extraGuests:0');
  assert.equal(line(model.planArrivalSas(id, { removeAddedGuests: true })).offered, true);
  assert.equal(line(model.planArrivalSas(id, { removeAddedGuests: false })).offered, false);
  model.commitArrivalSas(id, { removeAddedGuests: true, offeredExtras: [] });
  const row = db.prepare('SELECT adults, extraGuestSurchargeOffered FROM reservations WHERE id = ?').get(id);
  assert.equal(row.adults, 2, 'the guests leave instead of staying at 0 €');
  assert.equal(row.extraGuestSurchargeOffered, 0, 'and re-adding one later bills again (rule 9)');
});

test('rule 8: the recalled platform line follows the removal at check-out too', () => {
  const id = stayWithOfferedPlatformGuests();
  const seed = model.buildDepartureSeed(id).offeredKeys;
  assert.ok(seed.includes('guests:removed') && !seed.includes('extraGuests:0'));
  const recalled = (plan) => plan.lines.find((l) => l.group === 'recalled' && l.key === 'extraGuests:0');
  assert.deepEqual([recalled(model.planDepartureSas(id, { removeAddedGuests: true })).addedGuests, recalled(model.planDepartureSas(id, { removeAddedGuests: true })).offered], [true, true]);
  assert.equal(recalled(model.planDepartureSas(id, { removeAddedGuests: false })).offered, false);
  model.commitDepartureSas(id, { removeAddedGuests: true });
  assert.equal(db.prepare('SELECT adults FROM reservations WHERE id = ?').get(id).adults, 2);
});

test('§4.1: the SAS history reads an offered gap line « (offert) »', SAS, () => {
  const { buildSasSnapshot, computeSasChanges } = sasAuditOf();
  const before = buildSasSnapshot({}, {});
  const after = buildSasSnapshot({}, { offeredGapLines: [{ label: 'Voyageur supplémentaire', qty: 1, amount: 75 }, { label: 'Linge de toilette', qty: 2, amount: 16 }] });
  const change = computeSasChanges(before, after).find((c) => c.field === 'offeredGaps');
  assert.equal(change.toText, 'Voyageur supplémentaire (offert), Linge de toilette ×2 (offert)');
  assert.equal(change.fromText, 'aucun');
});

test('§4.1: the history of a SAS commit that offers a gap line names it', SAS, () => {
  const id = stayRaised();
  model.commitArrivalSas(id, { offeredGapKeys: [`gap:opt:${LINEN}`] });
  const sas = sasPlugin();
  assert.match(sas.__test.snapshotSas(id).offeredGaps, /Linge de toilette.*\(offert\)/);
});

test('rule 6: a tourist tax the added people do not explain says why it cannot be offered (SAS and fiche card)', async () => {
  const { liveQuote } = require('./ledgerFixture');
  const id = stayRaised();
  const tax = model.planArrivalSas(id, {}).lines.find((l) => l.label === 'Complément de taxe de séjour');
  assert.deepEqual([tax.offerable, tax.reason], [false, 'Taxe de séjour due : non offrable']);
  const q = await liveQuote(id, { adults: 3, selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  const card = q.checkoutComplement.lines.find((l) => l.label === 'Complément de taxe de séjour');
  assert.deepEqual([card.offerable, card.reason], [undefined, 'Taxe de séjour due : non offrable']);
});
