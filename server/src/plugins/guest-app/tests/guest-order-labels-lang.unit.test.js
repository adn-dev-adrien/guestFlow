// specs/guest-app/guest-app.md rule 131 (reads rule 61; loop dec3 guest-shop-5) — what an English guest reads of a placed order (its lines, its promises, « Ma note ») is the article's title through the
// shop's translation lookup; the stored French title stays the team's. The equipment of a bath session carries its own translated label on the quote.
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../../sdk/registry');
const reservations = require('../../../domains/reservations/models/reservationsModel');

const {
  addBath, addOption, db, hasHourly, isoPlus, openOrdering, seedStay, sell,
} = require('./guestOrderFixtures');

function translate(entryKey, text) {
  db.prepare("INSERT INTO translation_entries (entryKey, kind, sourceText, seenAt) VALUES (?, 'x', 'x', '2099-01-01')").run(entryKey);
  db.prepare("INSERT INTO translation_values (entryKey, lang, text, sourceAtTime) VALUES (?, 'en', ?, 'x')").run(entryKey, text);
}

const BEER = addOption({ id: 3881, title: 'Bière blonde biscanna', priceType: 'per_stay', price: 6 });
const ROBE = addOption({ id: 3882, title: 'Peignoir', priceType: 'per_stay', price: 5 });
const BATH = addBath({ id: 3883 });
sell('option', BEER, { maxQuantity: 5 });
sell('resource', BATH);
db.prepare('UPDATE resources SET equipmentArticleRef = ? WHERE id = ?').run(`option:${ROBE}`, BATH);
translate(`option:${BEER}:title`, 'Biscanna blond beer');
translate(`option:${ROBE}:title`, 'Bathrobe');

test('an English guest reads the English title on the order, the bill and the stored line stays French', async () => {
  const stay = seedStay({ propertyId: 1 });
  const ctx = await openOrdering(stay);
  try {
    reservations.commitArrivalSas(stay, {});
    const placed = await ctx.call('POST', '/public/v1/guest/orders?lang=en', { lines: [{ kind: 'option', id: BEER, quantity: 2 }], payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const list = (await ctx.call('GET', '/public/v1/guest/orders?lang=en')).body.data.orders;
    assert.equal(list[0].lines[0].title, 'Biscanna blond beer');
    assert.equal(list[0].lines[0].label, '2 × Biscanna blond beer');
    const french = (await ctx.call('GET', '/public/v1/guest/orders?lang=fr')).body.data.orders;
    assert.equal(french[0].lines[0].label, '2 × Bière blonde biscanna');
    const note = (await ctx.call('GET', '/public/v1/guest/note?lang=en')).body.data;
    const labels = note.due.lines.map((l) => l.label).join(' | ');
    assert.match(labels, /Biscanna blond beer/, labels);
    assert.doesNotMatch(labels, /Bière/, labels);
  } finally { await ctx.close(); }
  assert.equal(JSON.parse(db.prepare('SELECT linesJson FROM guest_orders WHERE reservationId = ?').get(stay).linesJson)[0].title, 'Bière blonde biscanna');
});

test('the quote of a bath session names its equipment in the guest\'s language', { skip: !hasHourly }, async () => {
  const ctx = await openOrdering(seedStay({ propertyId: 1, start: 5, end: 9, checkedIn: 0 }));
  try {
    registry.ensure('hourly-resources').resourceBookingOffer = { equipmentFor: () => ({ ok: true, units: 1, label: 'Peignoir', line: { unitCents: 500 } }), limits: () => ({ ok: true, maxPeople: 6 }) };
    const sessions = [{ date: isoPlus(6), start: '10:00', end: '11:00', equipment: 1 }];
    const quote = await ctx.call('POST', '/public/v1/guest/orders/quote?lang=en', { lines: [{ kind: 'resource', id: BATH, sessions }] });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.equal(quote.body.data.lines[0].sessions[0].equipmentLabel, 'Bathrobe');
  } finally { await ctx.close(); }
});
