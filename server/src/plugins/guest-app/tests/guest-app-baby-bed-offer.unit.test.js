// specs/guest-app/guest-app-baby-bed-offer.md rules 2-4 — when the « lit bébé » card shows (each condition), what it says (price, « Offert », English) and its ceiling.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { offerOf, confirmationOf, stockRefusalOf } = require('../babyBedOffer');
const { openBaby, meOf, db, todayIso, addDaysToIsoDate } = require('./babyBedFixtures');

const FACTS = {
  babies: 1, babyBeds: 0, started: false, cotsFree: 1, sellsCots: true, unitCents: 500,
};

test('rule 2: each condition alone closes the card', () => {
  assert.ok(offerOf(FACTS));
  assert.equal(offerOf(null), null);
  assert.equal(offerOf({ ...FACTS, babies: 0 }), null, 'no baby');
  assert.equal(offerOf({ ...FACTS, babies: 2, babyBeds: 2 }), null, 'every baby has a cot');
  assert.equal(offerOf({ ...FACTS, sellsCots: false }), null, 'the lodging sells no cot');
  assert.equal(offerOf({ ...FACTS, cotsFree: 0 }), null, 'none free for the nights');
  assert.equal(offerOf({ ...FACTS, started: true }), null, 'the stay started');
});

test('rule 3: the unit price as the fiche bills it, « Offert » when it bills none, in English too', () => {
  const paid = offerOf(FACTS, 'fr');
  assert.deepEqual([paid.eyebrow, paid.text, paid.free], ['Pour bébé', 'Un lit bébé peut être installé pour votre arrivée.', false]);
  assert.match(paid.unitPriceLabel, /^5,00\s€ le lit pour le séjour$/);
  assert.equal(offerOf({ ...FACTS, unitCents: 0 }, 'fr').unitPriceLabel, 'Offert');
  const en = offerOf(FACTS, 'en');
  assert.equal(en.text, 'A baby cot can be set up for your arrival.');
  assert.equal(en.unitPriceLabel, '€5.00 per cot for the stay');
  assert.equal(offerOf({ ...FACTS, unitCents: 0 }, 'en').unitPriceLabel, 'Free');
});

test('rule 4: the ceiling is the cots free, not the babies; each count carries the server total', () => {
  const offer = offerOf({ ...FACTS, babies: 1, cotsFree: 3 });
  assert.equal(offer.max, 3);
  assert.deepEqual(offer.totals.map((t) => t.count), [1, 2, 3]);
  assert.match(offer.totals[1].label, /^Réserver · 10,00\s€$/);
  assert.equal(offerOf({ ...FACTS, unitCents: 0, cotsFree: 2 }).totals[1].label, 'Réserver · offert');
});

test('rules 6-7: the confirmation says the amount once, the refusal says what is left', () => {
  assert.match(confirmationOf(1, 500), /^Lit bébé réservé · 5,00\s€ ajoutés à votre note$/);
  assert.match(confirmationOf(2, 1000), /^2 lits bébé réservés · 10,00\s€ ajoutés à votre note$/);
  assert.equal(confirmationOf(1, 0), 'Lit bébé réservé · offert');
  assert.equal(confirmationOf(1, 500, 'en'), 'Baby cot booked · €5.00 added to your bill');
  assert.equal(stockRefusalOf(0), 'Plus aucun lit bébé n’est disponible pour vos dates.');
  assert.equal(stockRefusalOf(1), 'Il ne reste que 1 lit bébé pour vos dates.');
  assert.equal(stockRefusalOf(2), 'Il ne reste que 2 lits bébé pour vos dates.');
});

test('rule 2: /me carries the card of a real stay — price from the fiche, ceiling from the stock — and drops it when a condition fails', async () => {
  const ctx = await openBaby({ babies: 1, cots: 3 });
  try {
    const offer = (await meOf(ctx)).babyBedOffer;
    assert.equal(offer.max, 3);
    assert.equal(offer.unitPrice, 5);
    assert.match(offer.totals[2].label, /15,00/);
    db.prepare('UPDATE reservations SET babyBeds = 1 WHERE id = ?').run(ctx.stayId);
    assert.equal((await meOf(ctx)).babyBedOffer, undefined, 'one baby, one cot: nothing');
    db.prepare('UPDATE reservations SET babyBeds = 0, babies = 0 WHERE id = ?').run(ctx.stayId);
    assert.equal((await meOf(ctx)).babyBedOffer, undefined, 'a stay with no baby never gets the offer');
  } finally {
    await ctx.close();
  }
});

test('rule 2: no cot free, or a lodging that sells none: no card, no trace', async () => {
  const none = await openBaby({ babies: 1, cots: 0 });
  try {
    assert.equal((await meOf(none)).babyBedOffer, undefined);
  } finally {
    await none.close();
  }
  const unsold = await openBaby({ babies: 1, cots: 2, sells: false });
  try {
    assert.equal((await meOf(unsold)).babyBedOffer, undefined);
  } finally {
    await unsold.close();
  }
});

test('rule 3: a Booking stay bills no cot — « Offert »', async () => {
  const ctx = await openBaby({ babies: 1, cots: 2, platform: 'Booking' });
  try {
    const offer = (await meOf(ctx)).babyBedOffer;
    assert.deepEqual([offer.free, offer.unitPriceLabel, offer.totals[0].label], [true, 'Offert', 'Réserver · offert']);
  } finally {
    await ctx.close();
  }
});

test('rule 2: the card goes once the stay started', async () => {
  const ctx = await openBaby({ babies: 1, cots: 2 });
  try {
    assert.equal(sdk.core.reservations.babyBedFacts(ctx.stayId).started, false);
    db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(addDaysToIsoDate(todayIso(), -1), addDaysToIsoDate(todayIso(), 2), ctx.stayId);
    const facts = sdk.core.reservations.babyBedFacts(ctx.stayId);
    assert.equal(facts.started, true);
    assert.equal(offerOf(facts), null);
  } finally {
    await ctx.close();
  }
});
