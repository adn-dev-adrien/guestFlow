// specs/sas/arrival-sas-rework.md rules 42-45, 47 — a complement deferred « En fin de séjour » is a notice, payable by card, and the shop purchases
// are one quiet line; the home has no gate card.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, openOrdering, seedStay, sell,
} = fx;
const reservations = require('../../../domains/reservations/models/reservationsModel');
const { pendingOf } = require('../../../domains/reservations/utils/pendingStayItems');
const { departureDueOf } = require('../../../domains/reservations/utils/departureDue');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const { noticesOf, noteBalanceOf } = require('../notices');

const CIDER = addOption({ id: 991, title: 'Cidre', price: 6 });
sell('option', CIDER);

const place = (call, lines) => call('POST', '/public/v1/guest/orders', { lines, payment: 'note' });
const stayRow = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const sasDeferred = (id) => reservations.commitArrivalSas(id, { complementSettled: false });
const owedOf = (id) => pendingOf(reservations.getByIdWithDetails(id), { detailOf: (r) => reservations.arrivalComplementDetailOf(r) });
const complementNotice = (me) => (me.notices || []).find((n) => n.kind === 'complement');

function withStay(name, fn) {
  test(name, async () => {
    const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
    const card = fakeProvider();
    const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
    try {
      await fn({ stayId, card, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

withStay('rule 42 — a deferred complement is a notice with the departure wording, and the home\'s « En attente » subject still does not own it', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  sasDeferred(stayId);
  assert.equal(stayRow(stayId).complementDeferredToCheckout, 1);
  assert.equal(owedOf(stayId).complement, null);
  assert.equal(owedOf(stayId).deferred.amount, 12);
  const me = (await call('GET', '/public/v1/guest/me')).body.data;
  const notice = complementNotice(me);
  assert.equal(notice.text, 'Il vous reste 12 € à régler avant votre départ');
  assert.equal(notice.detail.total, 12);
  assert.equal(me.noteBalance, undefined, 'the complement is never the quiet note line');
});

withStay('rule 44 — the note offers the deferred complement; its card payment collects it once, clears the deferral, and the notice and the departure line go', async ({ stayId, call, card }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  sasDeferred(stayId);
  const note = (await call('GET', '/public/v1/guest/note')).body.data;
  assert.equal(note.payable.amount, 12);
  assert.equal(note.due.total, 12, 'counted once, in « À régler »');
  assert.equal(note.departure, undefined);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  const link = db.prepare("SELECT * FROM payment_links WHERE type = 'complement' AND reservationId = ? ORDER BY id DESC").get(stayId);
  assert.equal(link.amountCents, 1200);
  card.pay(link.providerLinkId);
  const result = await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  assert.equal(result.effect, 'guest-note-paid', JSON.stringify(result));
  const row = stayRow(stayId);
  assert.deepEqual([row.complementPaid, row.complementPaidCash, row.complementDeferredToCheckout], [1, 0, 0]);
  assert.equal(owedOf(stayId).deferred, null);
  assert.deepEqual(departureDueOf(reservations.getByIdWithDetails(stayId)), { pending: 0, note: 0 });
  const me = (await call('GET', '/public/v1/guest/me')).body.data;
  assert.equal(complementNotice(me), undefined);
  assert.equal((await call('GET', '/public/v1/guest/note')).body.data.payable, null);
});

withStay('rule 42 — the departure line asks the deferred complement until it is collected', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  sasDeferred(stayId);
  assert.equal(departureDueOf(reservations.getByIdWithDetails(stayId)).pending, 12);
});

// A stay under way: what it sells is the stay's remainder, shown as one quiet line and never as a notice.
test('rule 45 — purchases on their own: `noteBalance`, no notice; nothing at 0 €', async () => {
  const stayId = seedStay({ start: -1, end: 3 });
  const ctx = await openOrdering(stayId, { card: fakeProvider(), guestHost: 'sejour.example.test' });
  try {
    const { call } = ctx;
    reservations.commitArrivalSas(stayId, {});
    assert.equal((await call('GET', '/public/v1/guest/me')).body.data.noteBalance, undefined);
    await place(call, [{ kind: 'option', id: CIDER, quantity: 4 }]);
    const me = (await call('GET', '/public/v1/guest/me')).body.data;
    assert.deepEqual(me.noteBalance, { amount: 24, text: 'Votre note : 24 €' });
    assert.equal(complementNotice(me), undefined);
  } finally {
    await ctx.close();
  }
});

test('rule 45 — nothing before the arrival SAS', async () => {
  const stayId = seedStay({ start: -1, end: 3, checkedIn: 0 });
  const ctx = await openOrdering(stayId, { card: fakeProvider(), guestHost: 'sejour.example.test' });
  try {
    await place(ctx.call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
    assert.equal((await ctx.call('GET', '/public/v1/guest/me')).body.data.noteBalance, undefined);
  } finally {
    await ctx.close();
  }
});

const deferred = {
  amount: 60.4,
  lines: [
    {
      label: 'Voyageur supplémentaire', labelEn: 'Extra guest', detail: '1 × 25 € × 2 nuits', detailEn: '1 × €25 × 2 nights', quantity: 1, amount: 50,
    },
    { label: 'Linge', quantity: 2, amount: 10.4 },
  ],
};

test('rule 43 — the sheet lines carry their arithmetic in the guest\'s language', () => {
  const [fr] = noticesOf({ deferred }, 'fr');
  assert.equal(fr.text, 'Il vous reste 60,40 € à régler avant votre départ');
  assert.deepEqual(fr.detail.lines[0], {
    label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', quantity: 1, amount: 50, amountLabel: '50 €',
  });
  assert.equal(fr.detail.lines[1].detail, undefined);
  const [en] = noticesOf({ deferred }, 'en');
  assert.match(en.text, /^You have .*60\.40.* left to pay before you leave$/);
  assert.equal(en.detail.lines[0].label, 'Extra guest');
  assert.equal(en.detail.lines[0].detail, '1 × €25 × 2 nights');
  assert.equal(en.detail.lines[1].label, 'Linge', 'no English words: the French ones');
});

test('rule 44 — the sheet\'s button states what « Régler ma note » really bills when purchases sit beside the complement', () => {
  assert.equal(noticesOf({ deferred, payable: { total: 84.4, note: 24 } }, 'fr')[0].detail.payLabel, '84,40 €');
  assert.equal(noticesOf({ deferred, payable: { total: 60.4, note: 0 } }, 'fr')[0].detail.payLabel, undefined);
});

test('rule 45 — words of the quiet line, both languages, never the complement', () => {
  assert.deepEqual(noteBalanceOf({ payable: { total: 84.4, note: 24 } }, 'fr'), { amount: 24, text: 'Votre note : 24 €' });
  assert.equal(noteBalanceOf({ payable: { total: 84.4, note: 24 } }, 'en').text, 'Your bill: €24');
  assert.equal(noteBalanceOf({ payable: { total: 60.4, note: 0 } }), null);
  assert.equal(noteBalanceOf(null), null);
});

test('the pending complement keeps its own wording', () => {
  assert.equal(noticesOf({ complement: { amount: 12, lines: [] } }, 'fr')[0].text, 'Il vous reste un complément à régler de 12 €');
});

test('rule 43 — the detail of an amount typed by hand adds up to what is asked', () => {
  const row = { arrivalSasDoneAt: new Date().toISOString(), complementAmount: 5, complementDeferredToCheckout: 1 };
  const { deferred: owed } = pendingOf(row, { detailOf: () => ({ detail: [{ label: 'A', qty: 1, amount: 12 }, { label: 'B', qty: 1, amount: 20 }] }) });
  assert.deepEqual(owed.lines.map((l) => [l.label, l.amount]), [['A', 12], ['B', 20], ['Ajustement', -27]]);
});

test('rule 44 — no « Ma note » in the lodging: the notice stays, without a payment', () => {
  assert.equal(noticesOf({ deferred }, 'fr', { canPay: false })[0].detail.atDesk, true);
  assert.equal(noticesOf({ deferred }, 'fr')[0].detail.atDesk, undefined);
});

async function underWay(fn) {
  const stayId = seedStay({ start: -1, end: 3 });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    reservations.commitArrivalSas(stayId, {});
    await place(ctx.call, [{ kind: 'option', id: CIDER, quantity: 4 }]);
    await fn({ stayId, card, call: ctx.call });
  } finally {
    await ctx.close();
  }
}

for (const typed of [10, 40]) {
  test(`rule 44 — an end-of-stay total typed by hand (${typed} € for 24 € of purchases) is never charged online`, () => underWay(async ({ stayId, call }) => {
    db.prepare('UPDATE reservations SET endOfStayComplementAmount = ?, endOfStayComplementAmountOverride = ? WHERE id = ?').run(typed, typed, stayId);
    const left = Math.min(typed, 24);
    assert.equal((await call('GET', '/public/v1/guest/me')).body.data.noteBalance.amount, left);
    const note = (await call('GET', '/public/v1/guest/note')).body.data;
    assert.equal(note.payable, null);
    assert.deepEqual(note.due.lines.map((l) => [l.label, l.amount]), [['Achats du séjour', left]]);
    assert.notEqual((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  }));
}

test('rule 44 — a deferred complement and purchases paid in one link leave nothing to collect', () => underWay(async ({ stayId, card, call }) => {
  db.prepare('UPDATE reservations SET complementAmount = 60.4, complementPaid = 0, complementPaidCash = 0, complementDeferredToCheckout = 1 WHERE id = ?').run(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  const link = db.prepare('SELECT * FROM payment_links WHERE reservationId = ? ORDER BY id DESC').get(stayId);
  assert.equal(link.amountCents, 8440);
  card.pay(link.providerLinkId);
  const result = await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  assert.equal(result.effect, 'guest-note-paid', JSON.stringify(result));
  assert.deepEqual(departureDueOf(reservations.getByIdWithDetails(stayId)), { pending: 0, note: 0 });
  assert.equal(reservations.planDepartureSas(stayId, {}).grandTotal, 0, 'the departure SAS asks nothing');
}));
