// specs/resources/outside-booking-fiche-page.md rules 1-3, 24-27, 29 — what GET /api/resource-bookings/:id/fiche answers for the page to render: the booking with its card state and
// SAS state, the resource summary, the occupied slots of its day, the « Options proposées » in order, the sale lines, the summary figures and the ledger rows in the reservation ledger's row contract.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id, user) => (await f.callPage('getFiche', { id, user })).body.fiche;
const sale = (id, body, user) => f.callPage('writeSale', { id, body, user });

test('rule 1 — the fiche payload carries the booking as every route answers it: card state, actions, arrivalSasDone', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks({ startTime: '12:00', endTime: '13:00', people: 2 });
  const { booking } = await fiche(id);
  assert.equal(booking.id, id);
  assert.deepEqual(booking.cardState, { state: 'toCollect', label: 'À encaisser', remainingCents: 5000 });
  assert.deepEqual(booking.actions, { noShow: true });
  assert.equal(booking.arrivalSasDone, false);
  assert.ok(!('arrivalSasLock' in booking), 'an administrator\'s payload is not locked');
  assert.equal(booking.people, 2);
});

test('rule 1 — the resource summary: opening hours, step, minimum duration, capacity, turnover; the occupied slots of the day, the booking itself among them', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book({ startTime: '14:00', endTime: '15:00' });
  const page = await fiche(id);
  assert.deepEqual(
    [page.resource.name, page.resource.openTime, page.resource.closeTime, page.resource.slotMinutes, page.resource.minimumUsageMinutes, typeof page.resource.capacity, typeof page.resource.turnoverMinutes],
    ['Bain fictif', '10:00', '22:00', 30, 60, 'number', 'number'],
  );
  assert.deepEqual(page.occupiedSlots.map((slot) => [slot.id, slot.startTime, slot.endTime]), [[id, '14:00', '15:00']]);
});

test('rule 26 — the options are the resource\'s « Options proposées », in the list\'s order, each with its price rule and what the visit holds of it', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const before = await fiche(id);
  assert.deepEqual(before.options.map((o) => [o.articleRef, o.label, o.priceRule.unitCents, o.selected, o.quantity]), [
    [optionRef(f.beer), 'Bière locale', 650, false, 0],
    [optionRef(f.lemonade), 'Limonade', 400, false, 0],
  ]);
  assert.ok(before.options.every((o) => typeof o.priceRule.unitLabel === 'string'));
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 3 }] })).code, 200);
  const after = await fiche(id);
  const lemonade = after.options.find((o) => o.articleRef === optionRef(f.lemonade));
  assert.deepEqual([lemonade.selected, lemonade.quantity, lemonade.totalCents, lemonade.offered, lemonade.status], [true, 3, 1200, false, 'due']);
});

test('rule 26 — an option switched on becomes a line of the visit\'s sale; quantity, « Offrir » and off follow, an unknown option is refused', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const on = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2, offered: false }] });
  assert.equal(on.code, 200);
  assert.deepEqual(on.body.fiche.lines.filter((l) => l.articleRef === optionRef(f.beer)).map((l) => [l.label, l.quantity, l.totalCents, l.status]), [['Bière locale', 2, 1300, 'due']]);
  assert.equal(on.body.fiche.summary.totalCents, 6300);

  const more = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 3, offered: false }] });
  assert.deepEqual(more.body.fiche.options[0].quantity, 3);
  assert.equal(more.body.fiche.summary.totalCents, 6950, 'a changed quantity replaces the line, it does not add a second');
  assert.equal(more.body.fiche.lines.filter((l) => l.articleRef === optionRef(f.beer) && l.status !== 'cancelled').length, 1);

  const offered = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 3, offered: true }] });
  assert.equal(offered.body.fiche.options[0].offered, true);
  assert.equal(offered.body.fiche.summary.totalCents, 5000, 'an offered option costs nothing');
  assert.deepEqual(offered.body.fiche.summary.options.map((o) => [o.offered, o.totalCents, o.catalogueCents]), [[true, 0, 1950]]);

  const off = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 0 }] });
  assert.equal(off.body.fiche.options[0].selected, false);
  assert.equal(off.body.fiche.summary.totalCents, 5000);

  const unknown = await sale(id, { options: [{ articleRef: optionRef(f.breakfast), quantity: 1 }] });
  assert.deepEqual([unknown.code, unknown.body.code], [400, 'OPTION_UNKNOWN']);
});

test('rule 26 — the sale write is judged before the model: bad quantities, duplicates and the reception are refused; a paid option\'s quantity is not rewritten', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  for (const options of [[{ articleRef: optionRef(f.beer), quantity: 1.5 }], [{ articleRef: optionRef(f.beer), quantity: -1 }], [{ articleRef: optionRef(f.beer), quantity: 100 }],
    [{ articleRef: optionRef(f.beer), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 2 }], 'beer', [{ quantity: 1 }]]) {
    const refused = await sale(id, { options });
    assert.deepEqual([refused.code, refused.body.code], [400, 'INVALID_PAYLOAD'], JSON.stringify(options));
  }
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] }, f.RECEPTION)).body.code, 'ADMIN_ONLY');
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] });
  assert.equal((await f.callPage('pay', { id, body: { tenders: f.card(5650), shortfall: null } })).code, 200);
  const paid = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }] });
  assert.deepEqual([paid.code, paid.body.code], [409, 'OPTION_PAID']);
});

test('rule 27 — « Prix ajusté » and « Réduction (%) »: the session line is re-priced, its gross kept, the options and the total follow', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const adjusted = await sale(id, { session: { adjustedCents: 4000 } });
  assert.equal(adjusted.code, 200);
  const { session } = adjusted.body.fiche.summary;
  assert.deepEqual([session.brutCents, session.totalCents, session.adjusted, session.adjustCents], [5000, 4000, true, 4000]);
  assert.equal(adjusted.body.fiche.summary.totalCents, 4000);

  const reduced = await sale(id, { session: { adjustedCents: null, reductionPercent: 10 } });
  assert.deepEqual([reduced.body.fiche.summary.session.totalCents, reduced.body.fiche.summary.session.reductionPercent], [4500, 10]);

  const cleared = await sale(id, { session: { adjustedCents: null, reductionPercent: null } });
  assert.deepEqual([cleared.body.fiche.summary.session.totalCents, cleared.body.fiche.summary.session.adjusted], [5000, false]);

  const withOption = await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }], session: { reductionPercent: 20 } });
  assert.equal(withOption.body.fiche.summary.totalCents, 4400, 'the reduction covers the session, not the option');
  assert.equal(withOption.body.fiche.booking.totalPrice, 40, 'the booking\'s stored figure follows the document\'s session');
});

test('rule 27 — the typed prices are judged strictly (integer cents, a percent from 0 to 100) and an offered session stays offered', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  for (const body of [{ session: { adjustedCents: 40.5 } }, { session: { adjustedCents: -1 } }, { session: { reductionPercent: 101 } }, { session: { reductionPercent: '10' } }, { ledger: { seance: 1.5 } }, { session: 'x' }]) {
    const refused = await sale(id, body);
    assert.deepEqual([refused.code, refused.body.code], [400, 'INVALID_PAYLOAD'], JSON.stringify(body));
  }
  const line = (await fiche(id)).summary;
  assert.equal(line.session.totalCents, 5000, 'nothing was written by a refused body');
});

test('rule 27 — « Montant ajusté » freezes the total: the session absorbs the difference when an option changes; below the options it is refused', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const frozen = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }], ledger: { seance: 6000 } });
  assert.equal(frozen.code, 200);
  assert.deepEqual([frozen.body.fiche.summary.totalCents, frozen.body.fiche.summary.session.totalCents, frozen.body.fiche.summary.buckets[0].overrideCents], [6000, 4700, 6000]);
  const row = frozen.body.fiche.ledger.rows.find((r) => r.key === 'seance');
  assert.deepEqual([row.amount, row.amountEdit.adjusted, row.amountEdit.help], [60, true, 'Montant figé — l’écart est absorbé par le total de la séance.']);

  const more = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }, { articleRef: optionRef(f.lemonade), quantity: 1 }] });
  assert.equal(more.body.fiche.summary.totalCents, 6000, 'the total stays frozen, the session gives way');
  assert.equal(more.body.fiche.summary.session.totalCents, 4300);

  const low = await sale(id, { ledger: { seance: 1000 } });
  assert.deepEqual([low.code, low.body.code], [409, 'LEDGER_AMOUNT_TOO_LOW']);
  assert.equal((await fiche(id)).summary.totalCents, 6000, 'a refused write changes nothing');

  const auto = await sale(id, { ledger: { seance: null } });
  assert.equal(auto.body.fiche.summary.totalCents, 5000 + 1300 + 400);
  assert.equal(auto.body.fiche.ledger.rows[0].amountEdit.adjusted, false);
});

test('rule 27 — the ledger rows are in the reservation ledger\'s row contract: key, label, amount, state, tone, stateLabel, action, amountEdit, detail', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  const { ledger } = await fiche(id);
  assert.equal(ledger.rows.length, 1);
  const [row] = ledger.rows;
  for (const key of ['key', 'label', 'amount', 'state', 'tone', 'stateLabel', 'action', 'amountEdit', 'detail']) assert.ok(key in row, key);
  assert.deepEqual([row.key, row.label, row.amount, row.state, row.tone, row.stateLabel], ['seance', 'Séance', 50, 'due', 'due', 'À payer à l’arrivée']);
  assert.deepEqual([row.action.kind, row.action.label, row.action.dateLabel, row.action.split.dueCents], ['mark', 'Marquer payé', 'Perçu le', 5000]);
  assert.ok(row.action.split.methods.some((m) => m.value === 'card'));
  assert.deepEqual(Object.keys(row.amountEdit).sort(), ['adjusted', 'autoCents', 'editable', 'help', 'max', 'min', 'mode', 'paidCents', 'reason']);
  assert.deepEqual(ledger.remaining, { label: 'Reste à percevoir', amount: 50, tone: 'due', settled: false });
});

test('rule 27 — « Marquer payé » (the body the PaymentMarkForm sends) writes a payment row; a shortfall left « à percevoir » keeps a reste row; the summary says paid and left', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  const part = await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.cash(2000), shortfall: { kind: 'due' } } });
  assert.equal(part.code, 200);
  const page = await fiche(id);
  assert.deepEqual(page.ledger.payments.map((r) => [r.key.replace(/\d+$/, 'N'), r.amount, r.state]), [['payment-N', 20, 'paid']]);
  const [paid] = page.ledger.payments;
  const [rest] = page.ledger.rows;
  assert.equal(paid.stateLabel.startsWith('Perçu le '), true);
  assert.ok(paid.stateLabel.endsWith('Espèces'));
  assert.deepEqual([paid.action.kind, paid.action.label, paid.amountEdit.editable, paid.paidDate], ['modify', 'Modifier', false, DAY]);
  assert.deepEqual([rest.label, rest.state, rest.stateLabel, rest.amountEdit.paidCents, rest.remainingCents], ['Séance', 'due', 'Reste 30,00\u00a0€', 2000, 3000]);
  assert.deepEqual([page.summary.paidCents, page.summary.remainingCents, page.booking.cardState.state], [2000, 3000, page.booking.cardState.state]);
  const settled = await f.callPage('pay', { id, body: { tenders: f.card(3000), shortfall: null } });
  assert.equal(settled.code, 200);
  const done = await fiche(id);
  assert.deepEqual(done.ledger.remaining, { label: 'Tout est perçu', amount: 0, tone: 'done', settled: true });
  assert.equal(done.ledger.payments.length, 2);
  assert.deepEqual([done.ledger.rows[0].state, done.ledger.rows[0].stateLabel], ['paid', 'Perçu']);
  assert.equal(done.summary.remainingCents, 0);
});

test('rule 27 — a payment is dated a real day, not in the future, not older than 5 years; a tender over the reste is refused', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  for (const [paidAt, code] of [['2029-02-30', 'PAID_AT_INVALID'], ['demain', 'PAID_AT_INVALID'], [`${DAY.slice(0, 4)}-12-31`, 'PAID_AT_FUTURE'], [`${Number(DAY.slice(0, 4)) - 6}-01-01`, 'PAID_AT_TOO_OLD']]) {
    const refused = await f.callPage('pay', { id, body: { paidAt, tenders: f.card(5000), shortfall: null } });
    assert.deepEqual([refused.code, refused.body.code], [400, code], paidAt);
  }
  const over = await f.callPage('pay', { id, body: { tenders: f.card(9000), shortfall: null } });
  assert.equal(over.code, 400);
  assert.equal((await fiche(id)).ledger.rows.every((r) => r.state !== 'paid'), true);
});

test('rule 27 — « Modifier » a counter payment: its tenders and day are rewritten, re-validated against the reste it would leave, journaled; a paid-in-full visit can be corrected', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(5000), shortfall: null } });
  const before = await fiche(id);
  const [row] = before.ledger.payments;
  assert.deepEqual(row.split.settlements[0].edit.tenders, [{ method: 'card', amountCents: 5000, internal: false }]);
  assert.equal(row.split.settlements[0].edit.dueCents, 5000);

  const edited = await f.callPage('amendPayment', { id, paymentId: row.paymentId, body: { paidAt: DAY, tenders: f.cash(5000), shortfall: null } });
  assert.equal(edited.code, 200);
  const after = edited.body.fiche;
  assert.equal(after.payments.length, 1);
  assert.deepEqual(after.payments[0].tenders.map((t) => [t.label, t.amountCents]), [['Espèces', 5000]]);
  assert.equal(after.summary.remainingCents, 0);
  assert.ok(after.history.some((h) => h.text.includes('modifié')));

  const tooMuch = await f.callPage('amendPayment', { id, paymentId: after.ledger.payments[0].paymentId, body: { tenders: f.cash(9000), shortfall: null } });
  assert.equal(tooMuch.code, 400);
  assert.equal((await fiche(id)).payments[0].receivedCents, 5000, 'a refused correction changes nothing');
  assert.deepEqual((await f.callPage('amendPayment', { id, paymentId: 9999, body: { tenders: f.cash(100) } })).body.code, 'PAYMENT_NOT_FOUND');
  assert.equal((await f.callPage('amendPayment', { id, paymentId: 1, body: { tenders: 'x' } })).body.code, 'INVALID_PAYLOAD');
  assert.equal((await f.callPage('amendPayment', { id, paymentId: 1, body: { tenders: f.cash(100) }, user: f.RECEPTION })).body.code, 'ADMIN_ONLY');
});

test('rule 27 — a payment that came through a link or a prepaid instrument is not the counter\'s: no « Modifier », 409 PAYMENT_NOT_EDITABLE', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.call('commit', { id, body: {} });
  const saleId = f.visits.saleIdOf(f.row(id));
  require('../../../domains/payments/utils/standaloneSale').receive(saleId, { method: 'card', amountCents: 5000, paidAt: DAY, source: 'payment-link:41' });
  const page = await fiche(id);
  const [row] = page.ledger.payments;
  assert.ok(row.stateLabel.endsWith('lien de paiement'));
  assert.equal(row.action, null);
  const refused = await f.callPage('amendPayment', { id, paymentId: row.paymentId, body: { tenders: f.cash(5000) } });
  assert.deepEqual([refused.code, refused.body.code], [409, 'PAYMENT_NOT_EDITABLE']);
});

test('rule 29 — the summary figures: gross and adjusted session, equipment, options with their offered flag, VAT, HT, total, paid, remaining', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }, { articleRef: optionRef(f.lemonade), quantity: 1, offered: true }], session: { reductionPercent: 10 } });
  const { summary } = await fiche(id);
  assert.deepEqual([summary.resourceName, summary.date, summary.startTime, summary.endTime], ['Bain fictif', DAY, '10:00', '11:00']);
  assert.deepEqual([summary.session.brutCents, summary.session.totalCents, summary.session.adjusted, summary.session.reductionPercent], [5000, 4500, true, 10]);
  assert.deepEqual(summary.options.map((o) => [o.label, o.quantity, o.totalCents, o.offered]), [['Bière locale', 2, 1300, false], ['Limonade', 1, 0, true]]);
  assert.equal(summary.totalCents, 5800);
  assert.equal(summary.htCents + summary.tvaCents, summary.totalCents);
  assert.ok(summary.vat.length >= 1 && summary.vat.every((v) => typeof v.rate === 'number'));
  assert.deepEqual([summary.paidCents, summary.remainingCents, summary.equipment], [0, 5800, null]);
});

test('rule 29 — the preview answers the same summary figures for a draft: the options typed, the adjusted price, the frozen amount; the same shape as the fiche', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const resourceId = f.newResource();
  f.proposeDrinks(resourceId);
  const draft = {
    resourceId, date: DAY, startTime: '17:00', endTime: '18:00', options: [{ articleRef: optionRef(f.beer), quantity: 2 }], session: { adjustedCents: 4000 },
  };
  const out = f.callHourly('preview', { body: draft }).body;
  assert.equal(out.total, 50, 'the price itself is unchanged');
  assert.deepEqual([out.summary.session.brutCents, out.summary.session.totalCents, out.summary.totalCents], [5000, 4000, 5300]);
  assert.deepEqual(out.summary.options.map((o) => [o.articleRef, o.quantity, o.totalCents]), [[optionRef(f.beer), 2, 1300]]);
  const frozen = f.callHourly('preview', { body: { ...draft, session: undefined, ledger: { seance: 6000 } } }).body;
  assert.deepEqual([frozen.summary.totalCents, frozen.summary.session.totalCents], [6000, 4700]);
  const low = f.callHourly('preview', { body: { ...draft, session: undefined, ledger: { seance: 500 } } }).body;
  assert.equal(low.summaryRefusals[0].code, 'LEDGER_AMOUNT_TOO_LOW');
  assert.ok(!('summary' in low));
  const stored = f.book({ startTime: '17:00', endTime: '18:00', resourceId });
  await sale(stored, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }], session: { adjustedCents: 4000 } });
  const page = (await fiche(stored)).summary;
  assert.deepEqual([page.session.brutCents, page.session.totalCents, page.totalCents, page.htCents, page.tvaCents], [out.summary.session.brutCents, out.summary.session.totalCents, out.summary.totalCents, out.summary.htCents, out.summary.tvaCents]);
});

test('rule 27 — the adjusted price survives a slot move: the gross follows the new slot, the typed price stays', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book({ startTime: '10:00', endTime: '11:00' });
  await sale(id, { session: { adjustedCents: 4000 } });
  const moved = f.bookings.update(id, { startTime: '10:00', endTime: '12:00' });
  assert.ok(!moved.error, moved.error);
  const { summary } = await fiche(id);
  assert.deepEqual([summary.session.brutCents, summary.session.totalCents], [10000, 4000]);
});

test('rule 27 — a paid session cannot be lowered without the administrator\'s confirmation of the refund (409 LINE_PAID), and is lowered with it', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('pay', { id, body: { tenders: f.card(5000), shortfall: null } });
  const refused = await sale(id, { session: { adjustedCents: 4000 } });
  assert.deepEqual([refused.code, refused.body.code], [409, 'LINE_PAID']);
  assert.equal((await fiche(id)).summary.session.totalCents, 5000);
  const confirmed = await sale(id, { session: { adjustedCents: 4000 }, confirmRefund: true });
  assert.equal(confirmed.code, 200);
  assert.equal(confirmed.body.fiche.summary.session.totalCents, 4000);
});

// rule 26 — a paid option whose quantity changes from the fiche is refused with its own code `OPTION_PAID` (never `LINE_PAID`, which the page answers by asking to confirm a refund: confirming would
// loop); the sale write is one transaction, so a refusal leaves the typed price and the options as they were.
test('rule 26 — a paid option whose quantity changes: 409 OPTION_PAID with or without confirmRefund, nothing of the same write is kept', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  assert.equal((await f.callPage('pay', { id, body: { tenders: f.card(5650), shortfall: null } })).code, 200);
  const before = (await f.callPage('getFiche', { id })).body.fiche;
  for (const confirmRefund of [false, true]) {
    const refused = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }], session: { adjustedCents: 3000 }, ...(confirmRefund ? { confirmRefund } : {}) });
    assert.deepEqual([refused.code, refused.body.code], [409, 'OPTION_PAID'], `confirmRefund ${confirmRefund}`);
    assert.match(refused.body.error, /mini SAS/);
    assert.equal(refused.body.field, optionRef(f.beer));
  }
  const after = (await f.callPage('getFiche', { id })).body.fiche;
  assert.deepEqual(after.options, before.options);
  assert.deepEqual(after.summary, before.summary);
  assert.equal(after.booking.sessionAdjustCents ?? null, before.booking.sessionAdjustCents ?? null);
});
