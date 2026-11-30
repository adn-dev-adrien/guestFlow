// specs/accounting/reconciliation-link-any-fiche.md — link a credit to any fiche (rules 1-14) and expect the Mollie reserve it
// leaves. Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, row, addReservation, credit } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

test.beforeEach(() => { reset(); });

const START = dayAt(-140);
const REF = 'REF T19274230.2611.01';
const lines = () => db.prepare('SELECT * FROM bank_reconciliation_lines ORDER BY id').all();
const splitsOf = () => db.prepare("SELECT * FROM mollie_payment_splits WHERE sourceType = 'manual'").all();
const pair = (transactionId, reservationId, ledgerKey, amountCents) => ({ transactionId, reservationId, ledgerKey, amountCents });

// A platform stay long over (out of the period) whose end-of-stay complement the guest paid to the host by card on a Qonto invoice.
const gruat = (over = {}) => addReservation({
  clientId: 2, reservationNumber: '202609004', platform: 'Booking', startDate: dayAt(-153), endDate: dayAt(-150),
  finalPrice: 14, balanceAmount: 0, depositAmount: 0, endOfStayComplementAmount: 14, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: dayAt(-104), ...over,
});
const settle = (payments = [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: `${dayAt(-104)}T10:00:00Z`, description: 'F-2026-013', splitId: null }]) => createSettlementsModel(db).store(
  { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120, costsCents: 0, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' }, payments,
);
const mollie = (id, cents, daysAgo, over = {}) => mollieCredit(id, cents, daysAgo, { reference: REF, ...over });
const setup = (credits, opts = {}) => {
  const ctx = build({ startDate: START, ...opts });
  ctx.transactions.upsertMany(credits, { bankAccountId: 'acc-1' });
  return ctx;
};
const rowsOf = (answer, id) => answer.body.otherFiches.items.find((f) => f.reservation.id === id).rows;

test('rules 1, 5 — « Autres fiches » finds a fiche by name, booking number or property, and only with a text token', () => {
  const id = gruat();
  const other = addReservation({ clientId: 1, startDate: dayAt(-12), endDate: dayAt(-10) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const found = (q) => controller.candidates({ transactionId: 'm1', q }).body.otherFiches;
  assert.deepEqual(found('rossi').items.map((f) => f.reservation.id), [id]);
  assert.deepEqual(found('202609004').items.map((f) => f.reservation.id), [id], 'a booking number finds that fiche alone');
  assert.deepEqual(found('gîte').items.map((f) => f.reservation.id), [id], 'a fiche whose rows the first groups list is left out (rule 4)');
  assert.ok(other);
  assert.equal(found('14'), null, 'an amount alone is no search over every fiche');
  assert.equal(found(''), null);
  assert.equal(found('r'), null, 'one character is no text token');
  assert.equal(found('rossi').items[0].reservation.outOfPeriod, true);
});

test('rule 5 — a cancelled stay and a devis are not fiches of the search', () => {
  const live = gruat();
  gruat({ reservationNumber: '202609005', cancelledAt: dayAt(-90) });
  gruat({ reservationNumber: '202609006', kind: 'devis' });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  assert.deepEqual(controller.candidates({ transactionId: 'm1', q: 'rossi' }).body.otherFiches.items.map((f) => f.reservation.id), [live]);
});

test('rules 2, 3 — the incoming rows only, with their state words and what is already linked', () => {
  const id = gruat({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153), cautionReturned: 1, cautionReturnedDate: dayAt(-149) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const rows = rowsOf(controller.candidates({ transactionId: 'm1', q: 'rossi' }), id);
  const keys = rows.map((r) => r.ledgerKey);
  assert.ok(keys.includes('endOfStayComplement'));
  assert.ok(keys.includes('cautionReceived'));
  assert.equal(keys.some((k) => /Returned|refund|na$/.test(k)), false, 'outgoing rows never');
  const complement = rows.find((r) => r.ledgerKey === 'endOfStayComplement');
  assert.equal(complement.amountCents, 1400);
  assert.equal(complement.stateLabel, `Perçue le ${dayAt(-104).slice(8, 10)}/${dayAt(-104).slice(5, 7)}`);
  assert.equal(complement.linkedCents, 0);
  assert.equal(complement.linkableCents, 1400);
});

test('rule 1 — amount and date tokens of the same search filter the rows', () => {
  const id = gruat({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  assert.deepEqual(rowsOf(controller.candidates({ transactionId: 'm1', q: 'rossi 14' }), id).map((r) => r.ledgerKey), ['endOfStayComplement']);
  assert.deepEqual(rowsOf(controller.candidates({ transactionId: 'm1', q: 'rossi 500' }), id).map((r) => r.ledgerKey), ['cautionReceived']);
  assert.equal(controller.candidates({ transactionId: 'm1', q: 'rossi 9999' }).body.otherFiches.items.length, 0);
});

test('rule 4 — at most 20 fiches a page, most recent stay first, « Afficher plus » beyond', () => {
  Array.from({ length: 23 }, (_, i) => gruat({ reservationNumber: `2026091${String(i).padStart(2, '0')}`, endDate: dayAt(-150 + i), startDate: dayAt(-153 + i) }));
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const first = controller.candidates({ transactionId: 'm1', q: 'rossi' }).body.otherFiches;
  assert.equal(first.total, 23);
  assert.equal(first.items.length, 20);
  const ends = first.items.map((f) => f.reservation.endDate);
  assert.deepEqual([...ends].sort().reverse(), ends);
  assert.equal(controller.candidates({ transactionId: 'm1', q: 'rossi', othersOffset: 20 }).body.otherFiches.items.length, 3);
});

test('rule 4 — a row the first groups already list is not repeated under « Autres fiches »', () => {
  const id = addReservation({ clientId: 2, depositAmount: 300, depositDueDate: dayAt(-9), balanceAmount: 700, finalPrice: 1000, startDate: dayAt(-21), endDate: dayAt(-19) });
  const { controller } = setup([credit('c1', 30000)]);
  const body = controller.candidates({ transactionId: 'c1', q: 'rossi' }).body;
  const listed = [...body.likely, ...body.others.items].filter((r) => r.reservationId === id).map((r) => r.ledgerKey);
  assert.ok(listed.includes('deposit'));
  const under = body.otherFiches.items.flatMap((f) => f.rows.map((r) => r.ledgerKey));
  assert.equal(under.includes('deposit'), false);
  assert.equal(under.includes('balance'), false);
});

test('rules 6, 10 — the real case: 11,20 € of a Mollie settlement linked to a paid complement of a finished platform stay', () => {
  const id = gruat();
  settle();
  const { controller, transactions, model } = setup([mollie('m1', 1120, 100)]);
  const preview = controller.previewAllocation({ transactionIds: ['m1'], receiptKeys: [`${id}|endOfStayComplement`] });
  assert.equal(preview.body.valid, true);
  assert.deepEqual(preview.body.pairs, [pair('m1', id, 'endOfStayComplement#immediat', 1120)]);
  assert.equal(preview.body.reserves.length, 1);
  assert.equal(preview.body.reserves[0].reserveCents, 280);
  assert.match(preview.body.reserves[0].message, /^Retenue Mollie 2,80\s€ attendue sur cette ligne vers le \d\d\/\d\d\/\d{4}$/);
  const answer = controller.linkBatch({ pairs: preview.body.pairs, user: USER });
  assert.equal(answer.status, 201);
  assert.deepEqual(lines().map((l) => [l.reservationId, l.ledgerKey, l.amountCents]), [[id, 'endOfStayComplement#immediat', 1120]]);
  const [split] = splitsOf();
  assert.equal(split.sourceKey, 'tr_abc');
  assert.equal(split.reservationId, id);
  assert.equal(split.ledgerKey, 'endOfStayComplement');
  assert.deepEqual([split.grossCents, split.reserveCents, split.immediateCents], [1400, 280, 1120]);
  assert.equal(row(id).endOfStayComplementPaidDate, dayAt(-104), 'a row already perçue is not written again');
  const { body } = controller.list({ view: 'done' });
  const immediate = body.items.find((i) => i.key === `${id}|endOfStayComplement#immediat`);
  assert.equal(immediate.state, 'reconciled', 'the linked row joins the reconciliation out of the period');
  const reserve = controller.list({ view: 'waiting' }).body.items.find((i) => i.key === `${id}|endOfStayComplement#retenue`);
  assert.equal(reserve.expectedCents, 280);
  assert.equal(reserve.expectedDate, dayAt(-100 + 90), 'the reserve is expected at the immediate bank date + the hold');
  assert.ok(transactions && model);
});

test('rule 14 — « Rattacher des virements » on a finished fiche answers, with its rows', () => {
  const id = gruat();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const answer = controller.ficheCredits({ reservationId: id });
  assert.equal(answer.status, 200);
  assert.ok(answer.body.rows.some((r) => r.ledgerKey === 'endOfStayComplement'));
  assert.equal(controller.ficheCredits({ reservationId: 987654 }).status, 404);
});

test('rule 14 — from the fiche, the ticked credit and the ticked row link, whatever the dates', () => {
  const id = gruat();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const preview = controller.previewAllocation({ reservationId: id, transactionIds: ['m1'], receiptKeys: [`${id}|endOfStayComplement`] });
  assert.equal(preview.body.valid, true);
  assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
});

test('rule 6 — 11,20 € then the 2,80 € reserve fit in the 14,00 € row; a further cent does not (ROW_AMOUNT_EXCEEDED)', () => {
  const id = gruat();
  const { controller } = setup([credit('x1', 1120), credit('x2', 280), credit('x3', 1)]);
  const link = (tx, cents) => controller.linkBatch({ pairs: [pair(tx, id, 'endOfStayComplement', cents)], user: USER });
  assert.equal(link('x1', 1120).status, 201);
  assert.equal(link('x2', 280).status, 201);
  const refused = link('x3', 1);
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'ROW_AMOUNT_EXCEEDED');
  assert.equal(refused.body.errors[0].field, 'pairs.0');
  assert.match(refused.body.error, /^Dépasse la ligne : 14,00\s€ dont 14,00\s€ déjà rattachés\.$/);
  assert.equal(lines().length, 2);
});

test('rule 6 — the Mollie reserve expected on the row counts against the cap', () => {
  const id = gruat();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), credit('x1', 1)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const refused = controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 1)], user: USER });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'ROW_AMOUNT_EXCEEDED');
  const rows = rowsOf(controller.candidates({ transactionId: 'x1', q: 'rossi' }), id);
  const complement = rows.find((r) => r.ledgerKey === 'endOfStayComplement');
  assert.equal(complement.linkableCents, 0);
  assert.match(complement.detailLabel, /Déjà entièrement rattachée/);
});

test('rule 6 — a pair above what a row can still take is refused in the preview too, on the pair', () => {
  const id = gruat();
  const { controller } = setup([credit('x1', 2000)]);
  const answer = controller.previewAllocation({ pairs: [pair('x1', id, 'endOfStayComplement', 1500)] });
  assert.equal(answer.body.valid, false);
  assert.equal(answer.body.errors[0].code, 'ROW_AMOUNT_EXCEEDED');
  assert.equal(answer.body.errors[0].field, 'pairs.0');
});

test('rule 11 — a Mollie credit that is no payment of its settlement, or whose settlement was never read, says so', () => {
  const id = gruat();
  settle();
  const { controller } = setup([mollie('m1', 700, 100), mollie('m2', 700, 99, { reference: 'REF T19274230.2611.77' })]);
  const none = controller.previewAllocation({ pairs: [pair('m1', id, 'endOfStayComplement', 700)] });
  assert.equal(none.body.reserves[0].message, 'Aucune retenue attendue : ce montant ne correspond à aucun paiement Mollie du versement.');
  assert.deepEqual(none.body.pairs.map((p) => p.ledgerKey), ['endOfStayComplement']);
  const unknown = controller.previewAllocation({ pairs: [pair('m2', id, 'endOfStayComplement', 700)] });
  assert.equal(unknown.body.reserves[0].message, 'Détail Mollie inconnu : aucune retenue attendue.');
  controller.linkBatch({ pairs: none.body.pairs, user: USER });
  assert.equal(splitsOf().length, 0, 'no payment matched: no split is stored');
});

test('rule 10 — two credits paying two payments of one settlement store two splits, each payment at most once', () => {
  const a = gruat();
  const b = gruat({ reservationNumber: '202609007', endOfStayComplementPaidDate: dayAt(-103) });
  settle([
    { id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: null, description: '', splitId: null },
    { id: 'tr_def', kind: 'immediate', amountCents: 800, grossCents: 1000, reserveCents: 200, feeCents: 0, paidAt: null, description: '', splitId: null },
  ]);
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m2', 800, 100)]);
  const answer = controller.linkBatch({ pairs: [pair('m1', a, 'endOfStayComplement', 1120), pair('m2', b, 'endOfStayComplement', 800)], user: USER });
  assert.equal(answer.status, 201);
  assert.deepEqual(splitsOf().map((s) => [s.sourceKey, s.reservationId]).sort(), [['tr_abc', a], ['tr_def', b]]);
  const again = controller.previewAllocation({ pairs: [pair('m1', a, 'endOfStayComplement', 1120)] });
  assert.ok(again.body.errors.length > 0 || again.body.reserves.every((r) => r.reserveCents === 0), 'a payment already attached is not attached again');
});

test('rule 12 — the release of the reserve names the payment: proposed « sûr » and linked by itself when the automatic confirmation is on', async () => {
  const id = gruat();
  settle();
  const { controller, transactions, model } = setup([mollie('m1', 1120, 100), mollie('m3', 280, 1, { reference: 'REF T19274230.2702.01' })]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  createSettlementsModel(db).store(
    { id: 'stl_2', reference: '19274230.2702.01', settledAt: null, amountCents: 280, costsCents: 0, reserveHeldCents: 0, reserveReleasedCents: 280, source: 'balance' },
    [{ id: 'tr_abc', kind: 'release', amountCents: 280, grossCents: null, reserveCents: null, feeCents: null, paidAt: null, description: '', splitId: 'manual:tr_abc' }],
  );
  const reserve = controller.list({ view: 'todo' }).body.items.find((i) => i.key === `${id}|endOfStayComplement#retenue`);
  assert.equal(reserve.state, 'proposed');
  assert.equal(reserve.proposal.confidence, 'sur');
  await controller.runJob();
  assert.deepEqual(model.linesOfReceipt(id, 'endOfStayComplement#retenue').map((l) => [l.transactionId, l.amountCents, l.auto]), [['m3', 280, 1]]);
  assert.ok(transactions);
});

test('rule 12 — a reserve whose window has passed without a credit is late, a finished fiche included', () => {
  const id = gruat();
  settle();
  const { controller } = setup([mollie('m1', 1120, 140)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const reserve = controller.list({ view: 'todo' }).body.items.find((i) => i.key === `${id}|endOfStayComplement#retenue`);
  assert.equal(reserve.state, 'late');
});

test('rule 8 — a row still due is marked perçue by the credit, exactly as an open receipt is; a perçue row is not written', () => {
  const due = gruat({ reservationNumber: '202609010', endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  const paid = gruat({ reservationNumber: '202609011' });
  const { controller } = setup([credit('x1', 1400, { settledAt: `${dayAt(-100)}T09:00:00.000Z` }), credit('x2', 1400)]);
  const dueAnswer = controller.linkBatch({ pairs: [pair('x1', due, 'endOfStayComplement', 1400)], user: USER });
  assert.equal(dueAnswer.status, 201);
  assert.equal(dueAnswer.body.marked.length, 1);
  assert.equal(row(due).endOfStayComplementPaid, 1);
  assert.equal(row(due).endOfStayComplementPaidDate, dayAt(-100));
  const paidAnswer = controller.linkBatch({ pairs: [pair('x2', paid, 'endOfStayComplement', 1400)], user: USER });
  assert.equal(paidAnswer.status, 201);
  assert.equal(paidAnswer.body.marked.length, 0);
  assert.equal(row(paid).endOfStayComplementPaidDate, dayAt(-104), 'the fiche keeps the date it had');
});

test('rule 8 — a link to a tranche never writes the fiche', () => {
  const id = gruat({ endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const answer = controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  assert.equal(answer.status, 201);
  assert.equal(answer.body.marked.length, 0);
  assert.equal(row(id).endOfStayComplementPaid, 0);
});

test('rule 9 — the other rows of a finished fiche stay out: no gap is ever raised for them', () => {
  const id = gruat({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153) });
  const { controller } = setup([credit('x1', 1400, { settledAt: `${dayAt(-104)}T09:00:00.000Z` })]);
  assert.equal(controller.list({ view: 'todo' }).body.items.some((i) => i.reservation.id === id), false);
  assert.equal(controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 1400)], user: USER }).status, 201);
  const mine = controller.list({ view: 'done' }).body.items.filter((i) => i.reservation.id === id);
  assert.deepEqual(mine.map((i) => i.ledgerKey), ['endOfStayComplement']);
  assert.equal(controller.buildFicheBlock({ id }).lines.length, 1, 'the fiche shows its reconciliation block once a line is linked');
});

test('rule 9 — a row linked by hand to a finished fiche is « Rattaché au-delà de la ligne » when its amount drops below what is linked', () => {
  const id = gruat();
  const { controller } = setup([credit('x1', 1400, { settledAt: `${dayAt(-104)}T09:00:00.000Z` })]);
  controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 1400)], user: USER });
  db.prepare('UPDATE reservations SET endOfStayComplementAmount = 5 WHERE id = ?').run(id);
  const item = controller.list({ view: 'todo' }).body.items.find((i) => i.reservation.id === id);
  assert.equal(item.state, 'amount_gap');
});

test('rule 7 — rows of other fiches mix with open receipts of the period in one call', () => {
  const finished = gruat();
  const open = addReservation({ clientId: 1, depositAmount: 300, depositDueDate: dayAt(-9), balanceAmount: 700, finalPrice: 1000, startDate: dayAt(-21), endDate: dayAt(-19) });
  const { controller } = setup([credit('x1', 31400)]);
  const preview = controller.previewAllocation({ transactionIds: ['x1'], receiptKeys: [`${open}|deposit`, `${finished}|endOfStayComplement`] });
  assert.equal(preview.body.valid, true);
  assert.equal(preview.body.totalCents, 31400);
  assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
  assert.equal(lines().length, 2);
  assert.equal(row(open).depositPaid, 1);
});

test('rule 13 — « Défaire » on the immediate link removes the payment it recorded; refused once the reserve is linked', () => {
  const id = gruat();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m3', 280, 1, { reference: 'REF T19274230.2702.01' })]);
  controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  assert.equal(splitsOf().length, 1);
  assert.equal(controller.undo({ transactionId: 'm1', user: USER }).status, 200);
  assert.equal(splitsOf().length, 0);
  assert.equal(lines().length, 0);

  controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  const reserveLink = controller.linkBatch({ pairs: [pair('m3', id, 'endOfStayComplement#retenue', 280)], user: USER });
  assert.equal(reserveLink.status, 201);
  const refused = controller.undo({ transactionId: 'm1', user: USER });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'RESERVE_LINKED');
  assert.match(refused.body.error, /^Défaire d'abord la retenue du \d\d\/\d\d\.$/);
  assert.equal(splitsOf().length, 1);
  assert.equal(controller.undo({ transactionId: 'm3', user: USER }).status, 200);
  assert.equal(controller.undo({ transactionId: 'm1', user: USER }).status, 200);
  assert.equal(splitsOf().length, 0);
});

test('rule 6 — an unknown row of an existing fiche is refused (UNKNOWN_ROW, 404), an unknown fiche as before', () => {
  const id = gruat();
  const { controller } = setup([credit('x1', 1400)]);
  const row404 = controller.linkBatch({ pairs: [pair('x1', id, 'noSuchRow', 1400)], user: USER });
  assert.equal(row404.status, 404);
  assert.equal(row404.body.code, 'UNKNOWN_ROW');
  assert.equal(controller.linkBatch({ pairs: [pair('x1', 987654, 'balance', 1400)], user: USER }).status, 422);
  assert.equal(lines().length, 0);
});
