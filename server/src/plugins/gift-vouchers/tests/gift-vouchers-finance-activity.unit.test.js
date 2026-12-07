// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 23-25 — the gift vouchers as a card of the Suivi financier: the vouchers sold on the day they were
// collected, at their frozen VAT (the exact entries of the books), a refund avoir on its own day, a voucher given away ignored, units, the voucher used for a session in a
// note, and the caisse: a voucher sold into the caisse interne (specs/accounting/online-sale-invoices.md rule 7) is caisse, never revenue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./giftVoucherFixtures');

async function withShop(fn) {
  const fixture = fx.buildApi();
  const server = await fx.start(fixture);
  try {
    await fn({ ...fixture, server });
  } finally {
    await server.close();
  }
}

const NOVEMBER = { from: '2026-11-01', to: '2026-11-30', today: '2026-12-07' }; // date-literal-ok: the suite runs on its own clock, never the real today

test('rule 23 — each voucher sold is a revenue entry on its collection day, TTC and HT at the VAT frozen on it; the card is « Bons cadeaux »', () => withShop(async ({ api, server }) => {
  await fx.issueManual(server, { paymentMethod: 'card' });
  fx.setLodging(api, { vatRatePercent: '5,5' });
  await fx.issueManual(server, { paymentMethod: 'transfer', amountCents: 5000, senderName: 'Paul' });
  const [card] = api.financeActivity(NOVEMBER);
  assert.deepEqual([card.key, card.name], ['vouchers', 'Bons cadeaux']);
  assert.deepEqual(card.entries.map((e) => [e.date, e.revenue, e.revenueHt, e.collected, e.internalCash, e.toCollect, e.nature, e.label]), [
    ['2026-11-15', 150, 136.36, 150, 0, 0, 'Bon vendu', 'Bon cadeau BC-2026-0001'], // date-literal-ok: the suite runs on its own clock, never the real today
    ['2026-11-15', 50, 47.39, 50, 0, 0, 'Bon vendu', 'Bon cadeau BC-2026-0002'], // date-literal-ok: the suite runs on its own clock, never the real today
  ]);
}));

test('rule 23 — a voucher given away is no sale; the window keeps only its own days', () => withShop(async ({ api, server }) => {
  const given = await server.call('POST', '/api/gift-vouchers', { slug: api.campaigns.firstLodging().slug, outcome: 'offered', amountCents: 15000, recipientFirstName: 'Marie', recipientLastName: 'Durand' });
  assert.equal(given.status, 201, JSON.stringify(given.body));
  await fx.issueManual(server, { paymentMethod: 'card' });
  assert.equal(api.financeActivity(NOVEMBER)[0].entries.length, 1);
  assert.deepEqual(api.financeActivity({ ...NOVEMBER, from: '2026-11-16' })[0].entries, []); // date-literal-ok: the suite runs on its own clock, never the real today
}));

test('rule 23 — a cancelled voucher\'s refund reaches the card as a negative entry on the day the cancellation opened it', () => withShop(async ({ api, server }) => {
  const v = await fx.issueManual(server, { amountCents: 15000, date: '2026-11-01' }); // date-literal-ok: the suite runs on its own clock, never the real today
  await server.call('POST', `/api/gift-vouchers/${v.id}/cancel`, { reason: 'Le client a changé d’avis' });
  const entries = api.financeActivity(NOVEMBER)[0].entries;
  assert.deepEqual(entries.map((e) => [e.nature, e.revenue, e.revenueHt, e.collected]), [['Bon vendu', 150, 136.36, 150], ['Remboursement d’un bon', -150, -136.36, -150]]);
  assert.equal(entries.reduce((n, e) => n + e.revenue, 0), 0);
}));

test('rule 24 — the card has no caisse', () => withShop(async ({ api, server }) => {
  await fx.issueManual(server, { paymentMethod: 'cash' });
  assert.equal(api.financeActivity(NOVEMBER)[0].entries.reduce((n, e) => n + e.internalCash, 0), 0);
}));

test('rule 24 — a voucher sold into the caisse interne is the card\'s caisse, out of its revenue, and still a voucher sold; its cancellation gives the cash back', () => withShop(async ({ api, server }) => {
  const kept = await fx.issueManual(server, { paymentMethod: 'cash', internalCash: true, amountCents: 8000 });
  await fx.issueManual(server, { paymentMethod: 'card' });
  const [card] = api.financeActivity(NOVEMBER);
  const internal = card.entries.filter((e) => e.internalCash !== 0);
  assert.deepEqual(internal.map((e) => [e.revenue, e.revenueHt, e.collected, e.internalCash, e.nature]), [[0, 0, 0, 80, 'Bon vendu']]);
  assert.equal(card.entries.reduce((n, e) => n + e.revenue, 0), 150);
  assert.equal(card.caption, '2 bons vendus');
  await server.call('POST', `/api/gift-vouchers/${kept.id}/cancel`, { reason: 'Le client a changé d’avis' });
  const after = api.financeActivity(NOVEMBER)[0].entries;
  assert.equal(after.reduce((n, e) => n + e.internalCash, 0), 0);
  assert.equal(after.reduce((n, e) => n + e.revenue, 0), 150);
}));

test('rule 25 — units are the vouchers sold (a voucher on two VAT rates counts once), the caption says it, there is no occupancy nor price per unit', () => withShop(async ({ api, server }) => {
  assert.equal(api.financeActivity(NOVEMBER)[0].caption, 'aucun bon vendu');
  await fx.issueManual(server, {});
  assert.equal(api.financeActivity(NOVEMBER)[0].caption, '1 bon vendu');
  await fx.issueManual(server, {});
  const [card] = api.financeActivity(NOVEMBER);
  assert.deepEqual([card.caption, card.measure.units, card.measure.occupancy, card.measure.pricePerUnit, card.measure.volume], ['2 bons vendus', { value: 2, label: 'bons vendus' }, null, null, null]);
  assert.deepEqual(card.measure.notes, []);
}));

test('rule 25 — « dont N utilisés pour une séance »: read through the vouchers\' own uses, a session booked with one of the vouchers sold in the window', () => withShop(async ({ api, server, db }) => {
  const v = await fx.issueManual(server, {});
  db.prepare(`INSERT INTO gift_voucher_uses (voucherId, state, resourceId, date, startTime, endTime, email, holdRef, heldUntil, createdAt)
    VALUES (?, 'booked', 1, '2026-11-20', '10:00', '11:00', 'a@b.test', 'ref', '2026-11-20T10:00:00Z', '2026-11-16T10:00:00Z')`).run(v.id); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.deepEqual(api.financeActivity(NOVEMBER)[0].measure.notes, ['dont 1 utilisé pour une séance']);
}));
