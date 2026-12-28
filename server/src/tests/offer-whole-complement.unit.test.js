/**
 * specs/sas/offer-whole-complement.md §7 — offering the gap lines of the arrival complement, and the people added after payment.
 * Same stay as arrival-complement-gap-lines: 2 adults, 3 nights, linen 8 € a guest, an extra guest at 25 € a night above 2; acompte and
 * solde paid, then a 3rd guest joins: extra guest 75 €, linen 16 €, tourist tax 3,60 € — 94,60 €.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, createStay, seed, mark,
} = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const { restoredPartyOf, soldPartyOf } = require('../domains/reservations/utils/addedGuestsOffer');
const { overrideAfterOfferedGaps, isOfferableGapLine } = require('../domains/reservations/utils/offeredGaps');
const { todayIso } = require('../shared/localDate');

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

// `sold` = the party the solde was paid for, as the platform stays record it (the trigger only fires for them). Without it the tax rate is zeroed on the row: no whole
// number of adults explains the tax gap (a zero rate on the row, not a real rate change: that one is in offer-whole-complement-gap-party), so nothing names the people (§3.5 rule 16 — the stays whose tax the gap does explain are in offer-whole-complement-gap-party).
function stayRaised({ sold = true } = {}) {
  const id = createStay({ options: [{ optionId: LINEN, quantity: 2 }], selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  assert.equal(mark(id, { depositPaid: true, depositPaidDate: TODAY }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
  if (sold) db.prepare('UPDATE reservations SET touristTaxSoldAdults = 2, touristTaxSoldOccupants = 2 WHERE id = ?').run(id);
  save(id, (body) => { body.adults = 3; });
  if (!sold) db.prepare('UPDATE reservations SET touristTaxRate = 0 WHERE id = ?').run(id);
  return id;
}
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const planLines = (id, input = {}) => model.planArrivalSas(id, input).lines.filter((l) => String(l.key || '').startsWith('gap:') || l.addedGuests);
const lineOf = (id, label, input) => model.planArrivalSas(id, input).lines.find((l) => l.label === label);

test('pure — the sold party and the party to restore (children leave first, then teens)', () => {
  assert.equal(soldPartyOf({}), null);
  assert.deepEqual(soldPartyOf({ platformPaidAdults: 2, platformPaidOccupants: 3 }), { adults: 2, occupants: 3 });
  assert.equal(restoredPartyOf({ adults: 2, teens: 0, children: 1, touristTaxSoldAdults: 2, touristTaxSoldOccupants: 3 }), null, 'nobody added');
  const r = restoredPartyOf({ adults: 3, teens: 1, children: 2, touristTaxSoldAdults: 2, touristTaxSoldOccupants: 4 });
  assert.deepEqual([r.adults, r.teens, r.children, r.removedAdults, r.removedOthers], [2, 1, 1, 1, 1]);
  assert.equal(restoredPartyOf({ adults: 3, teens: 0, children: 0 }), null, 'a stay that records no sold party has nothing to restore');
});

test('pure — the tax no added person explains is never offerable; the override is the complement less the offered gaps', () => {
  assert.equal(isOfferableGapLine({ kind: 'gapTax', key: 'gap:tax' }), false);
  assert.equal(isOfferableGapLine({ kind: 'gapTax', key: 'gap:tax', addedGuests: true }), true);
  assert.equal(isOfferableGapLine({ kind: 'planTax', key: 'gap:planTax' }), false);
  assert.equal(isOfferableGapLine({ kind: 'gapOption', key: 'gap:opt:1' }), true);
  assert.equal(isOfferableGapLine({ kind: 'gapOption', key: 'opt:1' }), false);
  const detail = [{ kind: 'gapOption', key: 'gap:opt:60', amount: 16 }, { kind: 'gapTax', key: 'gap:tax', amount: 3.6, addedGuests: true }];
  assert.equal(overrideAfterOfferedGaps({ auto: 94.6, detail, keys: ['gap:opt:60', 'gap:tax'] }), 78.6, 'the added people leave by removal, never by amount');
  assert.equal(overrideAfterOfferedGaps({ auto: 94.6, detail, keys: [] }), null);
});

test('rule 1 — the gap lines are offerable by key; the tax of an unrecorded party is not', () => {
  const id = stayRaised({ sold: false });
  const lines = planLines(id);
  const byLabel = Object.fromEntries(lines.map((l) => [l.label, l]));
  assert.equal(byLabel['Voyageur supplémentaire'].offerable, true);
  assert.equal(byLabel['Voyageur supplémentaire'].key, 'gap:accommodation');
  assert.equal(byLabel['Linge de toilette'].offerable, true);
  assert.equal(byLabel['Linge de toilette'].key, `gap:opt:${LINEN}`);
  const tax = model.planArrivalSas(id, {}).lines.find((l) => l.label === 'Complément de taxe de séjour');
  assert.equal(tax.offerable, false, 'rule 6 — a tax no added person explains is reversed to the commune');
  assert.equal(tax.key, null);
});

test('rules 10-11 — an offered option gap lowers the complement, is stored by key and reads « Offert » when re-opened', () => {
  const id = stayRaised({ sold: false });
  const after = model.commitArrivalSas(id, { offeredGapKeys: [`gap:opt:${LINEN}`] });
  assert.equal(after, 78.6, '94,60 € less the linen gap');
  const row = rowOf(id);
  assert.equal(row.complementOfferedGaps, JSON.stringify([`gap:opt:${LINEN}`]));
  assert.equal(row.complementAmountOverride, 78.6);
  const allocation = JSON.parse(row.complementAllocation);
  assert.equal(allocation.tax, 3.6, 'the tax is never lowered');
  assert.equal(allocation.accommodation, 75, 'the accommodation keeps its own gap: the linen carries the cut');
  assert.equal(allocation.options, 0);
  const reopened = lineOf(id, 'Linge de toilette', {});
  assert.equal(reopened.offered, true);
  assert.equal(reopened.billed, 0);
  assert.equal(reopened.real, 16);
  assert.equal(model.planArrivalSas(id, {}).arrivalComplementTotal, 78.6);
  // Un-offering bills it back.
  assert.equal(model.commitArrivalSas(id, { offeredGapKeys: [] }), 94.6);
  assert.equal(rowOf(id).complementOfferedGaps, null);
  assert.equal(rowOf(id).complementAmountOverride, null);
});

test('rule 12 — a typed amount and an offered gap do not stack: the last gesture wins', () => {
  const id = stayRaised({ sold: false });
  model.commitArrivalSas(id, { offeredGapKeys: [`gap:opt:${LINEN}`] });
  // The fiche types an amount: it carries no keys any more, the typed total stands.
  db.prepare('UPDATE reservations SET complementAmountOverride = 90, complementOfferedGaps = NULL WHERE id = ?').run(id);
  assert.equal(model.commitArrivalSas(id, { offeredGapKeys: undefined }), 90, 'a SAS that offers nothing leaves the typed amount alone');
  // Offering a line afterwards replaces it.
  assert.equal(model.commitArrivalSas(id, { offeredGapKeys: ['gap:accommodation'] }), 19.6);
  assert.equal(rowOf(id).complementAmountOverride, 19.6);
});

test('rules 5, 9 — offering the added guest takes them off the reservation: the party is restored, both gaps vanish and the history says so', () => {
  const id = stayRaised();
  const preview = model.planArrivalSas(id, { removeAddedGuests: true });
  const guest = preview.lines.find((l) => l.label === 'Voyageur supplémentaire');
  const tax = preview.lines.find((l) => l.label === 'Complément de taxe de séjour');
  assert.deepEqual([guest.addedGuests, guest.offered, guest.billed], [true, true, 0]);
  assert.deepEqual([tax.addedGuests, tax.offerable, tax.offered, tax.billed], [true, true, true, 0], 'one gesture for the people and their tax');
  assert.equal(preview.addedGuestsRemoval.text, '1 adulte sera retiré de la réservation');
  assert.equal(rowOf(id).adults, 3, 'a preview writes nothing');
  assert.equal(preview.arrivalComplementTotal, 0, 'the complement of the stay once the person is gone');
  const after = model.commitArrivalSas(id, { removeAddedGuests: true });
  assert.equal(after, 0);
  const row = rowOf(id);
  assert.equal(row.adults, 2);
  assert.equal(row.complementAmount, 0);
  assert.equal(planLines(id).length, 0, 'the party is back to the paid party: nothing left to offer');
  const history = db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC").all(id).map((h) => h.changedFields).join('|');
  assert.match(history, /1 adulte retiré de la réservation/);
});

test('rule 3 — « Tout offrir »: every gap offered and the person removed leaves nothing to collect', () => {
  const id = stayRaised();
  const everything = { removeAddedGuests: true, offeredGapKeys: planLines(id).filter((l) => l.offerable && !l.addedGuests).map((l) => l.key) };
  assert.equal(model.commitArrivalSas(id, everything), 0);
  assert.equal(rowOf(id).adults, 2);
  assert.equal(model.planArrivalSas(id, {}).arrivalComplementTotal, 0);
});

test('rule 4 — a collected complement offers nothing: the lines are not offerable and the commit ignores the gesture', () => {
  const id = stayRaised();
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = ?').run(id);
  const before = rowOf(id);
  const lines = model.planArrivalSas(id, { removeAddedGuests: true, offeredGapKeys: ['gap:accommodation'] }).lines;
  assert.equal(lines.some((l) => String(l.key || '').startsWith('gap:') && l.offerable), false);
  model.commitArrivalSas(id, { removeAddedGuests: true, offeredGapKeys: ['gap:accommodation'] });
  const row = rowOf(id);
  assert.equal(row.adults, before.adults, 'the party stays');
  assert.equal(row.complementAmount, before.complementAmount);
  assert.equal(row.complementOfferedGaps, null);
});

test('departure SAS — the recalled gap lines are offerable too, and the person leaves with their tax', () => {
  const id = stayRaised();
  const plan = model.planDepartureSas(id, {});
  const guest = plan.lines.find((l) => l.group === 'recalled' && l.label === 'Voyageur supplémentaire');
  assert.deepEqual([guest.key, guest.offerable, guest.addedGuests], ['gap:accommodation', true, true]);
  const linen = plan.lines.find((l) => l.group === 'recalled' && l.label === 'Linge de toilette');
  assert.equal(linen.offerable, true);
  const offered = model.planDepartureSas(id, { removeAddedGuests: true, offeredGapKeys: [linen.key] });
  assert.equal(offered.recall.total, 0);
  assert.equal(offered.addedGuestsRemoval.text, '1 adulte sera retiré de la réservation');
  model.commitDepartureSas(id, { removeAddedGuests: true, offeredGapKeys: [linen.key] });
  assert.equal(rowOf(id).adults, 2);
  assert.equal(rowOf(id).complementAmount, 0);
});

const { liveQuote } = require('./ledgerFixture');

test('rule 2 — fiche: the live quote serves the card lines with their key and offer state (struck real amount, 0 €), priced under the offered gap', async () => {
  const id = stayRaised({ sold: false });
  const opts = { adults: 3, selectedOptions: [{ optionId: LINEN, quantity: 2 }] };
  const plain = await liveQuote(id, opts);
  const guest = plain.checkoutComplement.lines.find((l) => l.label === 'Voyageur supplémentaire');
  assert.deepEqual([guest.key, guest.offerable, guest.offered], ['gap:accommodation', true, false]);
  assert.equal(plain.checkoutComplement.lines.find((l) => l.label === 'Complément de taxe de séjour').offerable, undefined, 'rule 6 — no toggle on the commune\'s tax');
  const offered = await liveQuote(id, { ...opts, complementOfferedGaps: ['gap:accommodation', `gap:opt:${LINEN}`] });
  assert.equal(offered.complementAmount, 3.6, 'only the tourist tax is left to collect');
  const struck = offered.checkoutComplement.lines.find((l) => l.label === 'Voyageur supplémentaire');
  assert.deepEqual([struck.offered, struck.amount, struck.originalAmount], [true, 0, 75]);
});

test('fiche — « Tout offrir » on a stay holding an added guest: the quote is the stay without them and its lines read offered', async () => {
  const id = stayRaised();
  const quote = await liveQuote(id, { adults: 3, removeAddedGuests: true, selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  assert.equal(quote.complementAmount, 0);
  const guest = quote.checkoutComplement.lines.find((l) => l.label === 'Voyageur supplémentaire');
  assert.deepEqual([guest.addedGuests, guest.offered, guest.amount, guest.originalAmount], [true, true, 0, 75]);
  assert.equal(quote.addedGuestsRemoval.text, '1 adulte sera retiré de la réservation');
});

test('fiche — the save stores the offered keys under the adjustment and removes the added guests', () => {
  const id = stayRaised({ sold: false });
  save(id, (body) => { body.complementOfferedGaps = ['gap:accommodation', `gap:opt:${LINEN}`]; });
  assert.equal(rowOf(id).complementOfferedGaps, JSON.stringify(['gap:accommodation', `gap:opt:${LINEN}`]));
  assert.equal(rowOf(id).complementAmount, 3.6);
  const again = stayRaised();
  save(again, (body) => { body.removeAddedGuests = true; body.complementOfferedGaps = []; });
  assert.equal(rowOf(again).adults, 2);
  assert.equal(rowOf(again).complementAmount, 0);
});

// specs/sas/offer-whole-complement.md rule 5 — an accommodation gap the tariff cannot name (« Hébergement · écart ») still leaves with the added people.
test('rule 5: the unnamed accommodation gap is part of the added people gesture', () => {
  const { isAddedGuestsGap } = require('../domains/reservations/utils/addedGuestsOffer');
  assert.equal(isAddedGuestsGap({ kind: 'gapAccommodation', label: 'Hébergement' }), true);
  assert.equal(isAddedGuestsGap({ kind: 'gapAccommodation', label: 'Voyageur supplémentaire' }), true);
  assert.equal(isAddedGuestsGap({ kind: 'gapTax' }), true);
  assert.equal(isAddedGuestsGap({ kind: 'gapOption', label: 'Linge de toilette' }), false);
  assert.equal(isAddedGuestsGap({ kind: 'remainder' }), false);
});
