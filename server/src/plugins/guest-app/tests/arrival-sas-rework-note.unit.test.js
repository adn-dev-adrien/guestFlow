// specs/sas/arrival-sas-rework.md rules 13-14, 30-36 — « Ma note » and « Régler ma note »: the notices and the page come from the server, the card link bills
// exactly what is due, its paid effect collects the pending complement (and settles the sales as one note), and everything reads as paid at once.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, isoPlus, openOrdering, seedStay, sell,
} = fx;
const reservations = require('../../../domains/reservations/models/reservationsModel');
const { pendingOf } = require('../../../domains/reservations/utils/pendingStayItems');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const CIDER = addOption({ id: 991, title: 'Cidre', price: 6 });
sell('option', CIDER);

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

const place = (call, lines) => call('POST', '/public/v1/guest/orders', { lines, payment: 'note' });
const stayRow = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const pendingOfStay = (id) => pendingOf(reservations.getByIdWithDetails(id), { detailOf: (r) => reservations.arrivalComplementDetailOf(r) });
const sasPending = (id) => reservations.commitArrivalSas(id, { complementSettled: false, complementPending: true });

withStay('rule 30 — before the arrival SAS nothing is payable; once done and pending, the note offers the complement', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  let note = (await call('GET', '/public/v1/guest/note')).body.data;
  assert.equal(note.payable, null);
  sasPending(stayId);
  note = (await call('GET', '/public/v1/guest/note')).body.data;
  assert.equal(note.payable.amount, 12);
  assert.equal(note.due.total, 12);
  assert.ok(note.due.lines.length >= 1);
  assert.equal(note.paid.lines.length, 0);
});

withStay('rule 13 — /me carries the complement notice while pending, and no notice once the complement is collected', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  sasPending(stayId);
  const me = (await call('GET', '/public/v1/guest/me')).body.data;
  const complement = (me.notices || []).find((n) => n.kind === 'complement');
  assert.equal(complement.amount, 12);
  assert.equal(complement.detail.total, 12);
  reservations.settleArrivalComplement(stayId, { mode: 'cash', date: isoPlus(0) });
  const after = (await call('GET', '/public/v1/guest/me')).body.data;
  assert.equal((after.notices || []).some((n) => n.kind === 'complement'), false);
});

withStay('rules 31-35 — the link bills the payable amount; once paid the complement is collected by card, notices are gone, nothing is payable', async ({ stayId, call, card }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
  sasPending(stayId);
  const paying = await call('POST', '/public/v1/guest/note/pay');
  assert.equal(paying.status, 200, JSON.stringify(paying.body));
  assert.ok(paying.body.data.paymentUrl);
  const link = db.prepare("SELECT * FROM payment_links WHERE type = 'complement' AND reservationId = ? ORDER BY id DESC").get(stayId);
  assert.equal(link.amountCents, 1200);
  assert.deepEqual(JSON.parse(link.basketJson).carries, ['complement'], 'rule 37 — the link says it carries the complement');
  card.pay(link.providerLinkId);
  const result = await processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  assert.equal(result.effect, 'guest-note-paid', JSON.stringify(result));
  const row = stayRow(stayId);
  assert.equal(row.complementPaid, 1);
  assert.equal(row.complementPaidCash, 0);
  assert.equal(Number(row.complementPaidAtArrival || 0), 0, 'paid online, not at the desk: a re-opened SAS may not take it back');
  assert.equal(pendingOfStay(stayId).complement, null);
  const note = (await call('GET', '/public/v1/guest/note')).body.data;
  assert.equal(note.payable, null);
  assert.equal(note.due.total, 0);
  assert.ok(note.paid.lines.some((l) => l.amount === 12));
  const me = (await call('GET', '/public/v1/guest/me')).body.data;
  assert.equal((me.notices || []).some((n) => n.kind === 'complement'), false);
});

withStay('rule 33 — nothing due is refused; a second payment of the same link settles once', async ({ stayId, call, card }) => {
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 409);
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  await call('POST', '/public/v1/guest/note/pay');
  const link = db.prepare("SELECT * FROM payment_links WHERE type = 'complement' AND reservationId = ? ORDER BY id DESC").get(stayId);
  card.pay(link.providerLinkId);
  const settle = () => processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
  await settle();
  const again = await settle();
  assert.notEqual(stayRow(stayId).complementPaid, 0);
  assert.ok(again);
});

// A stay already under way: what it sells goes to the end-of-stay remainder, and « Régler ma note » settles it as one card note.
test('rules 30, 32, 33 — a mid-stay sale is payable, settled as a card note, and a later sale opens a new amount due', async () => {
  const stayId = seedStay({ start: -1, end: 3 });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    const { call } = ctx;
    reservations.commitArrivalSas(stayId, {});
    const placed = await place(call, [{ kind: 'option', id: CIDER, quantity: 2 }]);
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    let note = (await call('GET', '/public/v1/guest/note')).body.data;
    assert.equal(note.payable.amount, 12, JSON.stringify(note));
    const paying = await call('POST', '/public/v1/guest/note/pay');
    assert.equal(paying.status, 200, JSON.stringify(paying.body));
    const link = db.prepare("SELECT * FROM payment_links WHERE type = 'complement' AND reservationId = ? ORDER BY id DESC").get(stayId);
    assert.equal(link.amountCents, 1200);
    card.pay(link.providerLinkId);
    const result = await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
    });
    assert.equal(result.effect, 'guest-note-paid', JSON.stringify(result));
    const notes = JSON.parse(stayRow(stayId).midStaySettledNotes);
    assert.equal(notes.length, 1);
    assert.deepEqual([notes[0].method, notes[0].total, notes[0].source], ['card', 12, 'guestNote']);
    note = (await call('GET', '/public/v1/guest/note')).body.data;
    assert.equal(note.payable, null);
    assert.ok(note.paid.lines.some((l) => l.amount === 12));
    await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
    note = (await call('GET', '/public/v1/guest/note')).body.data;
    assert.equal(note.payable.amount, 6, 'a sale after a payment opens a new amount due');
  } finally {
    await ctx.close();
  }
});

// Review 2026-12-04 — a paid card order settles its own note (source guestOrder): « Déjà réglé » lists it once, as the order.
test('rule 14 — a card order paid during the stay is listed once in « Déjà réglé »', async () => {
  const stayId = seedStay({ start: -1, end: 3 });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    const { call } = ctx;
    reservations.commitArrivalSas(stayId, {});
    const placed = await call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CIDER, quantity: 2 }], payment: 'card' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const link = db.prepare('SELECT * FROM payment_links WHERE reservationId = ? ORDER BY id DESC').get(stayId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
    });
    const notes = JSON.parse(stayRow(stayId).midStaySettledNotes || '[]');
    assert.ok(notes.some((n) => n.source === 'guestOrder'), JSON.stringify(notes));
    const note = (await call('GET', '/public/v1/guest/note')).body.data;
    assert.equal(note.paid.total, 12, JSON.stringify(note.paid));
    assert.equal(note.paid.lines.filter((l) => !l.cancelled).length, 1);
  } finally {
    await ctx.close();
  }
});

// Review 2026-12-04 — a second tap on « Régler ma note » withdraws the first link: one open link per stay.
withStay('rule 31 — a new link withdraws the open one; only the last stays payable', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  const rows = db.prepare('SELECT status FROM guest_note_payments WHERE reservationId = ? ORDER BY id').all(stayId).map((r) => r.status);
  assert.deepEqual(rows, ['failed', 'open']);
  const links = db.prepare("SELECT status FROM payment_links WHERE type = 'complement' AND reservationId = ? ORDER BY id").all(stayId).map((r) => r.status);
  assert.equal(links[0], 'cancelled');
});
