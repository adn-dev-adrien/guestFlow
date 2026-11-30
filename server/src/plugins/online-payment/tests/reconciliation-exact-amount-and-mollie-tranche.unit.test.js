// specs/accounting/reconciliation-link-any-fiche.md rules 15-17 — a fiche whose row matches the credit to the cent is proposed
// without a search (15), the search is announced by the client (16: no server part), and a Mollie tranche takes a Mollie credit
// only (17). Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, addReservation, credit } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

test.beforeEach(() => { reset(); });

const START = dayAt(-140);
const REF = 'REF T19274230.2611.01';
const lines = () => db.prepare('SELECT * FROM bank_reconciliation_lines ORDER BY id').all();
const pair = (transactionId, reservationId, ledgerKey, amountCents) => ({ transactionId, reservationId, ledgerKey, amountCents });
const TRANCHE_REFUSAL = 'Cette ligne attend un versement Mollie : ce virement n\'en est pas un.';

// A platform stay long over (out of the period) whose end-of-stay complement was paid to the host: a perçue row of 14 €.
const stay = (over = {}) => addReservation({
  clientId: 2, reservationNumber: '202609004', platform: 'Booking', startDate: dayAt(-153), endDate: dayAt(-150),
  finalPrice: 14, balanceAmount: 0, depositAmount: 0, endOfStayComplementAmount: 14, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: dayAt(-104), ...over,
});
const settle = () => createSettlementsModel(db).store(
  { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120, costsCents: 0, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' },
  [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: `${dayAt(-104)}T10:00:00Z`, description: 'F-2026-013', splitId: null }],
);
// A credit that is no Mollie settlement (a platform payout, a transfer), `daysAgo` days ago.
const bankCredit = (id, cents, daysAgo) => credit(id, cents, { settledAt: `${dayAt(-daysAgo)}T08:00:00.000Z`, label: 'GREENGO', counterpartyName: 'GREENGO' });
const mollie = (id, cents, daysAgo, over = {}) => mollieCredit(id, cents, daysAgo, { reference: REF, ...over });
const setup = (credits) => {
  const ctx = build({ startDate: START });
  ctx.transactions.upsertMany(credits, { bankAccountId: 'acc-1' });
  return ctx;
};
const exact = (controller, id, q = '') => controller.candidates({ transactionId: id, q }).body.otherFiches;
const idsOf = (group) => group.items.map((f) => f.reservation.id);
const allKeys = (body) => [...body.likely, ...body.others.items].map((r) => r.key);

test('rule 15 — without a text token, the fiche whose row matches the credit to the cent is proposed, that row only', () => {
  const id = stay({ cautionAmount: 500, cautionReceived: 1, cautionReceivedDate: dayAt(-153) });
  stay({ reservationNumber: '202609099', endOfStayComplementAmount: 21, finalPrice: 21 });
  const { controller } = setup([bankCredit('c1', 1400, 100)]);
  const group = exact(controller, 'c1');
  assert.equal(group.exactAmount, true);
  assert.equal(group.nextOffset, null);
  assert.deepEqual(idsOf(group), [id]);
  assert.deepEqual(group.items[0].rows.map((r) => [r.ledgerKey, r.linkableCents]), [['endOfStayComplement', 1400]]);
  assert.equal(group.items[0].reservation.outOfPeriod, true);
});

test('rule 15 — the complement paid on arrival of a finished direct stay matches as well', () => {
  const id = addReservation({
    clientId: 2, platform: 'direct', startDate: dayAt(-153), endDate: dayAt(-150), finalPrice: 75.86, depositAmount: 0, balanceAmount: 0,
    complementAmount: 75.86, complementPaid: 1, complementPaidDate: dayAt(-149),
  });
  const { controller } = setup([bankCredit('c1', 7586, 100)]);
  const group = exact(controller, 'c1');
  assert.deepEqual(idsOf(group), [id]);
  assert.match(group.items[0].rows[0].ledgerKey, /omplement/);
  assert.equal(group.items[0].rows[0].linkableCents, 7586);
});

test('rule 15 — the window: ended 90 days before the credit still counts, 91 does not; starting 365 days after counts, 366 does not', () => {
  const inside = stay({ reservationNumber: '1', startDate: dayAt(-153), endDate: dayAt(-150) });
  const { controller } = setup([bankCredit('edge', 1400, 60), bankCredit('late', 1400, 59)]);
  assert.deepEqual(idsOf(exact(controller, 'edge')), [inside]);
  assert.equal(exact(controller, 'late'), null, 'ended 91 days before the credit');
  reset();
  const future = stay({ reservationNumber: '2', startDate: dayAt(265), endDate: dayAt(268) });
  const ctx = setup([bankCredit('f1', 1400, 100), bankCredit('f2', 1400, 101)]);
  assert.deepEqual(idsOf(exact(ctx.controller, 'f1')), [future], 'starts 365 days after the credit');
  assert.equal(exact(ctx.controller, 'f2'), null, 'starts 366 days after the credit');
});

test('rule 15 — at most 5 fiches, the stay closest to the credit date first', () => {
  const ids = [-150, -140, -131, -126, -120, -118, -146].map((end, i) => stay({ reservationNumber: `20260910${i}`, startDate: dayAt(end - 3), endDate: dayAt(end) }));
  const { controller } = setup([bankCredit('c1', 1400, 117)]);
  const group = exact(controller, 'c1');
  assert.equal(group.items.length, 5);
  assert.deepEqual(idsOf(group), [ids[5], ids[4], ids[3], ids[2], ids[1]], 'closest stay end first');
});

test('rule 15 — a cancelled stay and a devis are not proposed', () => {
  const live = stay();
  stay({ reservationNumber: '5', cancelledAt: dayAt(-90) });
  stay({ reservationNumber: '6', kind: 'devis' });
  const { controller } = setup([bankCredit('c1', 1400, 100)]);
  assert.deepEqual(idsOf(exact(controller, 'c1')), [live]);
});

test('rule 15 — null when no row matches to the cent', () => {
  stay();
  const { controller } = setup([bankCredit('c1', 1399, 100)]);
  assert.equal(exact(controller, 'c1'), null);
});

test('rule 4 — a row the first groups already list is not repeated in « Fiches au montant exact »', () => {
  addReservation({ clientId: 2, depositAmount: 0, balanceAmount: 700, finalPrice: 700, balanceDueDate: dayAt(-9), startDate: dayAt(-21), endDate: dayAt(-19) });
  const { controller } = setup([credit('c1', 70000)]);
  const body = controller.candidates({ transactionId: 'c1' }).body;
  assert.ok(allKeys(body).some((k) => k.endsWith('|balance')));
  assert.equal(body.otherFiches, null);
});

test('rule 15 — a text token restores rule 1 (« Autres fiches », text decides), flagged exactAmount: false', () => {
  const id = stay();
  const other = stay({ reservationNumber: '202609777', clientId: 1, endOfStayComplementAmount: 21, finalPrice: 21 });
  const { controller } = setup([bankCredit('c1', 1400, 100)]);
  const typed = exact(controller, 'c1', 'dupont');
  assert.equal(typed.exactAmount, false);
  assert.deepEqual(idsOf(typed), [other], 'every row of the fiche the text finds, whatever its amount');
  assert.deepEqual(idsOf(exact(controller, 'c1', 'rossi')), [id]);
});

test('rule 17 — a non-Mollie credit never sees a Mollie tranche: not likely, not in the other receipts, not in « Autres fiches »', () => {
  const id = stay();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), bankCredit('c2', 280, 99)]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const body = controller.candidates({ transactionId: 'c2' }).body;
  assert.equal(allKeys(body).some((k) => k.includes('#retenue') || k.includes('#immediat')), false);
  assert.equal(exact(controller, 'c2'), null, 'the 2,80 € reserve is not an exact match of a card payout');
  const typed = controller.candidates({ transactionId: 'c2', q: 'rossi' }).body.otherFiches;
  assert.equal(typed.items.flatMap((f) => f.rows).some((r) => r.ledgerKey.includes('#')), false);
});

test('rule 17 — a Mollie credit still sees and takes the reserve tranche', () => {
  const id = stay();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), mollie('m3', 280, 1, { reference: 'REF T19274230.2702.01' })]);
  controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  const body = controller.candidates({ transactionId: 'm3' }).body;
  assert.ok(allKeys(body).includes(`${id}|endOfStayComplement#retenue`));
  const preview = controller.previewAllocation({ transactionIds: ['m3'], receiptKeys: [`${id}|endOfStayComplement#retenue`] });
  assert.equal(preview.body.valid, true);
  assert.equal(controller.linkBatch({ pairs: [pair('m3', id, 'endOfStayComplement#retenue', 280)], user: USER }).status, 201);
});

test('rule 17 — the preview, the batch link and the legacy confirm refuse a non-Mollie credit on a tranche, nothing written', () => {
  const id = stay();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), bankCredit('c2', 280, 99)]);
  controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  const before = lines().length;
  const aimed = [pair('c2', id, 'endOfStayComplement#retenue', 280)];

  const preview = controller.previewAllocation({ pairs: aimed });
  assert.equal(preview.body.valid, false);
  assert.deepEqual(preview.body.errors.map((e) => [e.code, e.field, e.message]), [['MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT', 'pairs.0', TRANCHE_REFUSAL]]);

  const batch = controller.linkBatch({ pairs: aimed, user: USER });
  assert.equal(batch.status, 422);
  assert.equal(batch.body.code, 'MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT');
  assert.equal(batch.body.error, TRANCHE_REFUSAL);

  const legacy = controller.confirm({ transactionId: 'c2', allocations: [{ reservationId: id, ledgerKey: 'endOfStayComplement#retenue', amountCents: 280 }], user: USER });
  assert.equal(legacy.status, 422);
  assert.equal(legacy.body.code, 'MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT');
  assert.equal(lines().length, before);
});

test('rule 17 — the first-in, first-out of the preview never routes a non-Mollie credit onto a tranche', () => {
  const id = stay();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), bankCredit('c2', 280, 99)]);
  controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER });
  const preview = controller.previewAllocation({ transactionIds: ['c2'], receiptKeys: [`${id}|endOfStayComplement#retenue`] });
  assert.deepEqual(preview.body.pairs, []);
  assert.equal(preview.body.pairs.some((p) => p.ledgerKey.includes('#retenue')), false);
});

test('rules 6, 15 — a perçue row already linked in part is proposed for its remainder, and the preview takes it like linkBatch does', () => {
  const id = stay();
  const { controller } = setup([bankCredit('a', 700, 100), bankCredit('b', 700, 99)]);
  assert.equal(controller.linkBatch({ pairs: [pair('a', id, 'endOfStayComplement', 700)], user: USER }).status, 201);
  const group = exact(controller, 'b');
  assert.deepEqual(group.items[0].rows.map((r) => [r.ledgerKey, r.linkableCents]), [['endOfStayComplement', 700]]);
  const preview = controller.previewAllocation({ transactionIds: ['b'], receiptKeys: [`${id}|endOfStayComplement`] }).body;
  assert.equal(preview.valid, true, JSON.stringify(preview.errors));
  assert.deepEqual(preview.pairs.map((p) => [p.transactionId, p.ledgerKey, p.amountCents]), [['b', 'endOfStayComplement', 700]]);
  assert.equal(controller.linkBatch({ pairs: preview.pairs, user: USER }).status, 201);
  assert.equal(lines().reduce((sum, l) => sum + l.amountCents, 0), 1400);
});

test('rule 17 — a payout of Qonto\'s card terminal (card_acquirer_payout) is no Mollie credit: no tranche, and it stays « Non rattaché »', () => {
  const id = stay();
  settle();
  const { controller } = setup([mollie('m1', 1120, 100), credit('tpe', 280, {
    settledAt: `${dayAt(-30)}T05:00:00.000Z`, operationType: 'card_acquirer_payout', label: 'Paiements facturés', counterpartyName: 'Paiements facturés',
    reference: `Paiements-En-Personne-${dayAt(-31).slice(8, 10)}-${dayAt(-31).slice(5, 7)}-${dayAt(-31).slice(0, 4)}`,
  })]);
  assert.equal(controller.linkBatch({ pairs: [pair('m1', id, 'endOfStayComplement', 1120)], user: USER }).status, 201);
  const body = controller.candidates({ transactionId: 'tpe' }).body;
  assert.equal(allKeys(body).some((k) => k.includes('#')), false, 'the 2,80 € reserve is never offered to it');
  const refused = controller.linkBatch({ pairs: [pair('tpe', id, 'endOfStayComplement#retenue', 280)], user: USER });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'MOLLIE_TRANCHE_NEEDS_MOLLIE_CREDIT');
  const listed = controller.list({ view: 'todo' }).body.credits.find((c) => c.transactionId === 'tpe');
  assert.equal(listed.status, 'unmatched');
  assert.equal(listed.kind, 'cardBatch');
  assert.match(listed.note, /Paiements par carte sur place/);
});
