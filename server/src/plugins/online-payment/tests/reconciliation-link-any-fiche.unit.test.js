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
const vallon = (over = {}) => addReservation({
  clientId: 2, reservationNumber: '202609999', platform: 'Booking', startDate: dayAt(-153), endDate: dayAt(-150),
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
// Every item of the page, whatever its tab.
const everyItem = (controller) => ['todo', 'done', 'waiting'].flatMap((view) => controller.list({ view }).body.items);
const rowsOf = (answer, id) => answer.body.otherFiches.items.find((f) => f.reservation.id === id).rows;

test('rules 1, 5 — « Autres fiches » finds a fiche by name, booking number or property, and only with a text token', () => {
  const id = vallon();
  const other = addReservation({ clientId: 1, startDate: dayAt(-12), endDate: dayAt(-10) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const found = (q) => controller.candidates({ transactionId: 'm1', q }).body.otherFiches;
  assert.deepEqual(found('rossi').items.map((f) => f.reservation.id), [id]);
  assert.deepEqual(found('202609999').items.map((f) => f.reservation.id), [id], 'a booking number finds that fiche alone');
  assert.deepEqual(found('gîte').items.map((f) => f.reservation.id), [id], 'a fiche whose rows the first groups list is left out (rule 4)');
  assert.ok(other);
  assert.equal(found('14'), null, 'an amount alone is no search over every fiche');
  assert.equal(found(''), null);
  assert.equal(found('r'), null, 'one character is no text token');
  assert.equal(found('rossi').items[0].reservation.outOfPeriod, true);
});

test('rule 5 — a cancelled stay and a devis are not fiches of the search', () => {
  const live = vallon();
  vallon({ reservationNumber: '202609005', cancelledAt: dayAt(-90) });
  vallon({ reservationNumber: '202609006', kind: 'devis' });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  assert.deepEqual(controller.candidates({ transactionId: 'm1', q: 'rossi' }).body.otherFiches.items.map((f) => f.reservation.id), [live]);
});

test('rules 2, 3 — the incoming rows only, with their state words and what is already linked', () => {
  const id = vallon({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153), cautionReturned: 1, cautionReturnedDate: dayAt(-149) });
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
  const id = vallon({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  assert.deepEqual(rowsOf(controller.candidates({ transactionId: 'm1', q: 'rossi 14' }), id).map((r) => r.ledgerKey), ['endOfStayComplement']);
  assert.deepEqual(rowsOf(controller.candidates({ transactionId: 'm1', q: 'rossi 500' }), id).map((r) => r.ledgerKey), ['cautionReceived']);
  assert.equal(controller.candidates({ transactionId: 'm1', q: 'rossi 9999' }).body.otherFiches.items.length, 0);
});

test('rule 4 — at most 20 fiches a page, most recent stay first, « Afficher plus » beyond', () => {
  Array.from({ length: 23 }, (_, i) => vallon({ reservationNumber: `2026091${String(i).padStart(2, '0')}`, endDate: dayAt(-150 + i), startDate: dayAt(-153 + i) }));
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
  const id = vallon();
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
  const id = vallon();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const answer = controller.ficheCredits({ reservationId: id });
  assert.equal(answer.status, 200);
  assert.ok(answer.body.rows.some((r) => r.ledgerKey === 'endOfStayComplement'));
  assert.equal(controller.ficheCredits({ reservationId: 987654 }).status, 404);
});

test('rule 14 — from the fiche, the ticked credit and the ticked row link, whatever the dates', () => {
  const id = vallon();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const preview = controller.previewAllocation({ reservationId: id, transactionIds: ['m1'], receiptKeys: [`${id}|endOfStayComplement`] });
  assert.equal(preview.body.valid, true);
  assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
});

test('rule 6 — 11,20 € then the 2,80 € reserve fit in the 14,00 € row; a further cent does not (ROW_AMOUNT_EXCEEDED)', () => {
  const id = vallon();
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
  const id = vallon();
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
  const id = vallon();
  const { controller } = setup([credit('x1', 2000)]);
  const answer = controller.previewAllocation({ pairs: [pair('x1', id, 'endOfStayComplement', 1500)] });
  assert.equal(answer.body.valid, false);
  assert.equal(answer.body.errors[0].code, 'ROW_AMOUNT_EXCEEDED');
  assert.equal(answer.body.errors[0].field, 'pairs.0');
});

test('rule 11 — a Mollie credit that is no payment of its settlement, or whose settlement was never read, says so', () => {
  const id = vallon();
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
  const a = vallon();
  const b = vallon({ reservationNumber: '202609007', endOfStayComplementPaidDate: dayAt(-103) });
  settle([
    { id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: null, description: '', splitId: null },
    { id: 'tr_def', kind: 'immediate', amountCents: 800, grossCents: 1000, reserveCents: 200, feeCents: 0, paidAt: null, description: '', splitId: null },
  ]);
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m2', 800, 100)]);
  const answer = controller.linkBatch({ pairs: [pair('m1', a, 'endOfStayComplement', 1120), pair('m2', b, 'endOfStayComplement', 800)], user: USER });
  assert.equal(answer.status, 201);
  assert.deepEqual(splitsOf().map((s) => [s.sourceKey, s.reservationId]).sort(), [['tr_abc', a], ['tr_def', b]]);
});

test('rule 10 — a payment already attached is attached once: a second credit of its amount links without a reserve', () => {
  const a = vallon();
  const b = vallon({ reservationNumber: '202609007' });
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m2', 1120, 99)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', a, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const again = controller.previewAllocation({ pairs: [pair('m2', b, 'endOfStayComplement', 1120)] });
  assert.equal(again.body.valid, true);
  assert.deepEqual(again.body.pairs.map((p) => p.ledgerKey), ['endOfStayComplement'], 'the payment is known: no immediate tranche');
  assert.equal(again.body.reserves[0].reserveCents, 0);
  assert.equal(again.body.reserves[0].message, 'Aucune retenue attendue : ce montant ne correspond à aucun paiement Mollie du versement.');
  assert.equal(controller.linkBatch({ pairs: again.body.pairs, user: USER }).status, 201);
  assert.equal(splitsOf().length, 1);
});

test('rule 10 — storing the payment of a split already attached refuses the whole link and writes nothing', () => {
  const a = vallon();
  const b = vallon({ reservationNumber: '202609007' });
  settle();
  const { controller, model } = setup([mollie('m1', 1120, 100), mollie('m2', 1120, 99)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', a, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const splits = require('../reconciliation/molliePaymentSplits').createSplitsModel(db);
  const [stored] = splitsOf();
  assert.throws(() => splits.storeManual({ reservationId: b, ledgerKey: 'endOfStayComplement', split: stored }), { code: 'MANUAL_SPLIT_NOT_STORED' });
  assert.equal(splitsOf().length, 1);
  assert.equal(model.linesOfReceipt(b, 'endOfStayComplement').length, 0);
});

test('rule 12 — the release of the reserve names the payment: proposed « sûr » and linked by itself when the automatic confirmation is on', async () => {
  const id = vallon();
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
  const id = vallon();
  settle();
  const { controller } = setup([mollie('m1', 1120, 140)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const reserve = controller.list({ view: 'todo' }).body.items.find((i) => i.key === `${id}|endOfStayComplement#retenue`);
  assert.equal(reserve.state, 'late');
});

test('rule 8 — a row still due is marked perçue by the credit, exactly as an open receipt is; a perçue row is not written', () => {
  const due = vallon({ reservationNumber: '202609010', endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  const paid = vallon({ reservationNumber: '202609011' });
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

test('rule 8 — a Mollie credit linked to a row still due marks the fiche perçue, dated by the credit; « Défaire » puts it due again', () => {
  const id = vallon({ endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const answer = controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  assert.equal(answer.status, 201);
  assert.deepEqual(answer.body.marked.map((m) => [m.reservationId, m.ledgerKey, m.date]), [[id, 'endOfStayComplement', dayAt(-100)]]);
  assert.equal(row(id).endOfStayComplementPaid, 1);
  assert.equal(row(id).endOfStayComplementPaidDate, dayAt(-100));
  assert.equal(splitsOf().length, 1, 'the reserve is expected all the same');
  assert.equal(controller.undo({ transactionId: 'm1', user: USER }).status, 200);
  assert.equal(row(id).endOfStayComplementPaid, 0, 'taken back with the credit');
  assert.equal(splitsOf().length, 0);
});

test('rule 8 — a Mollie credit on a row already perçue writes nothing on the fiche', () => {
  const id = vallon();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const answer = controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  assert.deepEqual(answer.body.marked, []);
  assert.equal(row(id).endOfStayComplementPaidDate, dayAt(-104));
});

test('rule 10 — an open receipt of the period linked to a Mollie credit records the payment too, from the credit side and from the fiche side', () => {
  const settleBoth = () => settle();
  settleBoth();
  const fromCredit = addReservation({ clientId: 2, depositAmount: 0, balanceAmount: 14, finalPrice: 14, balanceDueDate: dayAt(-101), startDate: dayAt(-105), endDate: dayAt(-103) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const preview = controller.previewAllocation({ transactionIds: ['m1'], receiptKeys: [`${fromCredit}|balance`] });
  assert.equal(preview.body.valid, true);
  assert.deepEqual(preview.body.pairs.map((p) => p.ledgerKey), ['balance#immediat']);
  assert.equal(preview.body.reserves[0].reserveCents, 280);
  const answer = controller.linkBatch({ pairs: [pair('m1', fromCredit, 'balance', 1120)], user: USER });
  assert.equal(answer.status, 201);
  assert.deepEqual(answer.body.marked.map((m) => m.ledgerKey), ['balance'], 'the row still due becomes perçue (rule 8)');
  assert.equal(row(fromCredit).balancePaid, 1);
  assert.deepEqual(splitsOf().map((x) => [x.reservationId, x.ledgerKey, x.sourceKey]), [[fromCredit, 'balance', 'tr_abc']]);
  const reserve = controller.list({ view: 'waiting' }).body.items.find((i) => i.key === `${fromCredit}|balance#retenue`);
  assert.equal(reserve.expectedCents, 280);
});

test('rule 10 — the same, from the fiche (« Rattacher des virements »)', () => {
  settle();
  const id = addReservation({ clientId: 2, depositAmount: 0, balanceAmount: 14, finalPrice: 14, balanceDueDate: dayAt(-101), startDate: dayAt(-105), endDate: dayAt(-103) });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const open = controller.ficheCredits({ reservationId: id }).body.receipts;
  assert.deepEqual(open.map((r) => r.key), [`${id}|balance`]);
  const preview = controller.previewAllocation({ reservationId: id, transactionIds: ['m1'] });
  assert.deepEqual(preview.body.pairs.map((p) => p.ledgerKey), ['balance#immediat']);
  assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
  assert.equal(splitsOf().length, 1);
  assert.equal(row(id).balancePaid, 1);
});

test('rule 9 — the other rows of a finished fiche stay out: no gap is ever raised for them', () => {
  const id = vallon({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153) });
  const { controller } = setup([credit('x1', 1400, { settledAt: `${dayAt(-104)}T09:00:00.000Z` })]);
  assert.equal(controller.list({ view: 'todo' }).body.items.some((i) => i.reservation.id === id), false);
  assert.equal(controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 1400)], user: USER }).status, 201);
  const mine = controller.list({ view: 'done' }).body.items.filter((i) => i.reservation.id === id);
  assert.deepEqual(mine.map((i) => i.ledgerKey), ['endOfStayComplement']);
  assert.equal(controller.buildFicheBlock({ id }), null, 'linked and reconciled: nothing asks for an action, no card (payment-row-status rule 13)');
  assert.equal(controller.ledgerBankStates(id).rows.endOfStayComplement.state, 'done', 'the state is the colour of its row');
});

test('rule 9 — a row already perçue, linked short of its amount, expects what is linked: reconciled, never a gap, never proposed', () => {
  const id = vallon();
  const { controller } = setup([credit('x1', 700, { settledAt: `${dayAt(-104)}T09:00:00.000Z` }), credit('x2', 700, { settledAt: `${dayAt(-100)}T09:00:00.000Z`, counterpartyName: 'ROSSI Lucia', label: 'ROSSI' })]);
  assert.equal(controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 700)], user: USER }).status, 201);
  const mine = everyItem(controller).filter((i) => i.reservation.id === id);
  assert.deepEqual(mine.map((i) => [i.ledgerKey, i.state]), [['endOfStayComplement', 'reconciled']]);
  assert.equal(controller.list({ view: 'todo' }).body.items.some((i) => i.reservation.id === id), false);
  assert.equal(controller.attention().gaps, 0);
  const body = controller.candidates({ transactionId: 'x2', q: 'rossi' }).body;
  assert.equal([...body.likely, ...body.others.items].some((r) => r.reservationId === id), false, 'its remainder is no open receipt');
});

test('rule 9 — the same for a Mollie credit short of any payment, or whose settlement was never read', () => {
  const id = vallon();
  settle();
  const { controller } = setup([mollie('m1', 700, 100), mollie('m2', 300, 99, { reference: 'REF T19274230.2611.77' })]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 700)], user: USER }).status, 201);
  assert.equal(controller.linkBatch({ pairs: [pair('m2', id, 'endOfStayComplement', 300)], user: USER }).status, 201);
  const mine = everyItem(controller).filter((i) => i.reservation.id === id);
  assert.deepEqual(mine.map((i) => i.state), ['reconciled']);
});

test('rule 9 — a row still due keeps its remainder expected (the fiche is not complete)', () => {
  const id = vallon({ endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  const { controller } = setup([credit('x1', 700, { settledAt: `${dayAt(-104)}T09:00:00.000Z` })]);
  assert.equal(controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 700)], user: USER }).status, 201);
  const item = everyItem(controller).find((i) => i.reservation.id === id);
  assert.equal(item.state, 'partial');
  assert.equal(item.expectedCents, 1400);
});

test('rule 7 — rows of other fiches mix with open receipts of the period in one call', () => {
  const finished = vallon();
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
  const id = vallon();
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
  const id = vallon();
  const { controller } = setup([credit('x1', 1400)]);
  const row404 = controller.linkBatch({ pairs: [pair('x1', id, 'noSuchRow', 1400)], user: USER });
  assert.equal(row404.status, 404);
  assert.equal(row404.body.code, 'UNKNOWN_ROW');
  assert.equal(controller.linkBatch({ pairs: [pair('x1', 987654, 'balance', 1400)], user: USER }).status, 422);
  assert.equal(lines().length, 0);
});

test('rule 1 — a booking number finds the fiche in the first groups too, and « Autres fiches » hides only the rows those groups show', () => {
  const id = addReservation({ clientId: 2, reservationNumber: '202611001', depositAmount: 300, depositDueDate: dayAt(-9), balanceAmount: 700, finalPrice: 1000, startDate: dayAt(-21), endDate: dayAt(-19) });
  const { controller } = setup([credit('c1', 30000)]);
  const body = controller.candidates({ transactionId: 'c1', q: '202611001' }).body;
  const listed = [...body.likely, ...body.others.items].filter((r) => r.reservationId === id).map((r) => r.ledgerKey).sort();
  assert.deepEqual(listed, ['balance', 'deposit'], 'a 9-digit number is text, not an amount that filters the receipts out');
  assert.deepEqual(body.otherFiches.items, [], 'nothing is repeated under « Autres fiches »');
});

test('rule 4 — a row the search filters out of the first groups is not hidden from « Autres fiches »', () => {
  const id = addReservation({ clientId: 2, reservationNumber: '202611002', depositAmount: 300, depositDueDate: dayAt(-9), balanceAmount: 700, finalPrice: 1000, startDate: dayAt(-21), endDate: dayAt(-19) });
  const { controller } = setup([credit('c1', 30000)]);
  // « 12/03 » matches no receipt date of the first groups; the fiche's rows are filtered by the same words, so none shows twice.
  const body = controller.candidates({ transactionId: 'c1', q: 'rossi 300' }).body;
  const first = [...body.likely, ...body.others.items].filter((r) => r.reservationId === id).map((r) => r.ledgerKey);
  const under = body.otherFiches.items.flatMap((f) => f.rows.map((r) => r.ledgerKey));
  assert.deepEqual(first, ['deposit']);
  assert.equal(under.includes('deposit'), false);
});

test('rule 6 — a row a receipt of the period already covers is not offered tickable (linkableCents 0)', () => {
  const { reservationId } = require('./mollieFixture').paidStay({ cents: 1400, daysAgo: 10, clientId: 2 });
  // Without the Mollie splits a paid link is a plain link receipt, expected net of the acquirer's fees.
  const { controller } = setup([credit('x1', 1355, { settledAt: `${dayAt(-9)}T09:00:00.000Z` }), credit('x2', 100)], { withSplits: false });
  assert.equal(controller.linkBatch({ pairs: [pair('x1', reservationId, 'balance', 1355)], user: USER }).status, 201);
  const rows = rowsOf(controller.candidates({ transactionId: 'x2', q: 'rossi' }), reservationId);
  const balance = rows.find((r) => r.ledgerKey === 'balance');
  assert.equal(balance.linkableCents, 0);
  assert.match(balance.detailLabel, /Déjà entièrement rattachée/);
});

test('rule 4 — « Afficher plus » goes beyond 200 fiches: the total is read in SQL, a page builds only its own rows', () => {
  const ids = Array.from({ length: 230 }, (_, i) => vallon({ reservationNumber: `2026${String(100000 + i)}`, startDate: dayAt(-1000 + i), endDate: dayAt(-997 + i) }));
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const page = (othersOffset) => controller.candidates({ transactionId: 'm1', q: 'rossi', othersOffset }).body.otherFiches;
  const first = page(0);
  assert.equal(first.total, 230);
  assert.equal(first.items.length, 20);
  assert.equal(first.nextOffset, 20);
  assert.equal(first.items[0].reservation.id, ids[229], 'most recent stay first');
  const far = page(200);
  assert.equal(far.items.length, 20);
  assert.equal(far.items[0].reservation.id, ids[29]);
  const last = page(220);
  assert.equal(last.items.length, 10);
  assert.equal(last.nextOffset, null);
});

test('rule 4 — a fiche left with no row by the amount filter is skipped, not counted as a page slot', () => {
  vallon();
  vallon({ reservationNumber: '202609008', endOfStayComplementAmount: 30, finalPrice: 30 });
  const { controller } = setup([mollie('m1', 1120, 100)]);
  const found = controller.candidates({ transactionId: 'm1', q: 'rossi 30' }).body.otherFiches;
  assert.equal(found.items.length, 1);
  assert.equal(found.total, 2, 'the total is what the text matches');
  assert.equal(found.nextOffset, null);
});

test('rule 10 — the fiche\'s own payment schedule shows the immediate share and the reserve of a payment attached by hand', () => {
  const id = vallon();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const tranches = controller.ledgerTranches(id);
  assert.ok(tranches, 'a finished fiche answers too');
  assert.equal(tranches.rows.endOfStayComplement.length, 2);
  assert.match(JSON.stringify(tranches.rows.endOfStayComplement), /immédiat/i);
  assert.match(JSON.stringify(tranches.rows.endOfStayComplement), /retenue/i);
});

test('rule 6 — the immediate share counts whole against the row: the fees Mollie kept leave no room', () => {
  const id = vallon();
  settle([{ id: 'tr_abc', kind: 'immediate', amountCents: 1070, grossCents: 1400, reserveCents: 280, feeCents: 50, paidAt: null, description: '', splitId: null }]);
  const { controller } = setup([mollie('m1', 1070, 100), credit('x1', 50)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1070)], user: USER }).status, 201);
  const complement = rowsOf(controller.candidates({ transactionId: 'x1', q: 'rossi' }), id).find((r) => r.ledgerKey === 'endOfStayComplement');
  assert.equal(complement.linkableCents, 0);
  const refused = controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 50)], user: USER });
  assert.equal(refused.body.code, 'ROW_AMOUNT_EXCEEDED');
});

test('rule 10 — two Mollie credits on the same row in one batch: the second is linked without a reserve, no misleading refusal', () => {
  const id = vallon({ endOfStayComplementAmount: 20, finalPrice: 20 });
  settle([
    { id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: null, description: '', splitId: null },
    { id: 'tr_def', kind: 'immediate', amountCents: 300, grossCents: 375, reserveCents: 75, feeCents: 0, paidAt: null, description: '', splitId: null },
  ]);
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m2', 300, 99)]);
  const preview = controller.previewAllocation({ pairs: [pair('m1', id, 'endOfStayComplement', 1120), pair('m2', id, 'endOfStayComplement', 300)] });
  assert.equal(preview.body.valid, true, JSON.stringify(preview.body.errors));
  assert.deepEqual(preview.body.pairs.map((p) => p.ledgerKey), ['endOfStayComplement#immediat', 'endOfStayComplement']);
  assert.equal(preview.body.reserves[1].message, 'Aucune retenue attendue : ce paiement Mollie est déjà connu sur cette ligne.');
  assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
  assert.equal(splitsOf().length, 1);
});

test('rule 14 — from a finished fiche whose only linkable item is a remainder, the row is offered and the preview resolves it', () => {
  const id = vallon({ endOfStayComplementPaid: 0, endOfStayComplementPaidDate: null });
  const { controller } = setup([credit('x1', 700, { settledAt: `${dayAt(-104)}T09:00:00.000Z` }), credit('x2', 700, { settledAt: `${dayAt(-103)}T09:00:00.000Z` })]);
  assert.equal(controller.linkBatch({ pairs: [pair('x1', id, 'endOfStayComplement', 700)], user: USER }).status, 201);
  const open = controller.ficheCredits({ reservationId: id }).body;
  const complement = open.rows.find((r) => r.ledgerKey === 'endOfStayComplement');
  assert.equal(complement.linkableCents, 700, 'the row is offered although a receipt lists its remainder');
  const preview = controller.previewAllocation({ reservationId: id, transactionIds: ['x2'], receiptKeys: [complement.key] });
  assert.equal(preview.body.valid, true);
  assert.deepEqual(preview.body.pairs.map((p) => [p.ledgerKey, p.amountCents]), [['endOfStayComplement', 700]]);
});
