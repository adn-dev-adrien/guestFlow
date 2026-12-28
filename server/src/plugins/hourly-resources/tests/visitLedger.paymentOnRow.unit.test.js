// specs/payments/payment-row-status.md rules 1-8, 10, 12, 15 — the money received is told on the row of the bucket it settled: one row per payment, its colour the state of the money.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildVisitLedger } = require('../visitLedger');

const bucket = (key, label, totalCents, paidCents, ref) => ({
  key, label, group: label, lines: [{ lineId: 1, ref, label, quantity: 1, totalCents, offered: false, status: 'due', settledCents: paidCents }],
  totalCents, paidCents, remainingCents: totalCents - paidCents, adjusted: false, overrideCents: null, autoCents: totalCents,
});
const SEANCE = (paid = 0) => bucket('seance', 'Séance', 5000, paid, 'L1');
const ARRIVAL = (paid = 0) => bucket('arrival', 'Complément d’arrivée', 1200, paid, 'L2');
const END = (paid = 0) => bucket('end', 'Complément de fin de séance', 1800, paid, 'L3');
// date-literal-ok: a fixed payment day, only worded as 26/12
const payment = (id, cents, tenders = [{ method: 'card', amountCents: cents }], extra = {}) => ({ id, paidAt: '2026-12-26', receivedCents: cents, tenders, source: null, ...extra });
const alloc = (paymentId, lineRef, amountCents) => ({ paymentId, lineRef, amountCents });
const ledger = (buckets, payments, allocations, reconciliationOf = null) => {
  const total = buckets.reduce((s, b) => s + b.totalCents, 0);
  const paid = buckets.reduce((s, b) => s + b.paidCents, 0);
  return buildVisitLedger({
    // date-literal-ok: the visit day, only used for the year
    booking: { date: '2026-12-26' }, document: { totals: { totalCents: total, paidCents: paid, remainingCents: total - paid }, document: { status: 'open' } }, payments, allocations, buckets, reconciliationOf,
  });
};
const BADGE = { pending: { tone: 'pending', label: 'À rapprocher' }, done: { tone: 'done', label: 'Rapproché' } };

test('rule 2 — one payment that settles a bucket is that bucket\'s row: no second line, the bucket keeps its key and its pencil', () => {
  const { rows } = ledger([SEANCE(5000)], [payment(7, 5000)], [alloc(7, 'L1', 5000)]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].key, rows[0].label, rows[0].amountCents, rows[0].state, rows[0].paymentId, rows[0].amountEdit.mode], ['seance', 'Séance', 5000, 'paid', 7, 'price']);
  assert.equal(rows[0].action.kind, 'modify');
});

test('rule 3 — a payment that settled two buckets is one row, « Séance + complément d\'arrivée », for the payment\'s amount', () => {
  const { rows } = ledger([SEANCE(5000), ARRIVAL(1200)], [payment(7, 6200)], [alloc(7, 'L1', 5000), alloc(7, 'L2', 1200)]);
  assert.deepEqual(rows.map((r) => [r.key, r.label, r.amountCents, r.paymentId]), [['seance+arrival', 'Séance + complément d’arrivée', 6200, 7]]);
});

test('rule 4 — a bucket paid in two payments has one row each (their share) and no reste; paid in part, a « — reste » row asks for the rest', () => {
  const two = ledger([SEANCE(5000)], [payment(7, 3000), payment(8, 2000)], [alloc(7, 'L1', 3000), alloc(8, 'L1', 2000)]).rows;
  assert.deepEqual(two.map((r) => [r.key, r.amountCents, r.state, r.amountEdit.mode]), [['seance:payment-7', 3000, 'paid', 'locked'], ['seance:payment-8', 2000, 'paid', 'locked']]);
  const part = ledger([SEANCE(2000), END()], [payment(7, 2000)], [alloc(7, 'L1', 2000)]).rows;
  assert.deepEqual(part.map((r) => [r.key, r.label, r.amountCents, r.state]), [
    ['seance:payment-7', 'Séance', 2000, 'paid'], ['seance', 'Séance — reste', 3000, 'due'], ['end', 'Complément de fin de séance', 1800, 'due'],
  ]);
  assert.equal(part[1].action.kind, 'mark');
  assert.equal(part[1].remainingCents, 3000);
});

test('rule 6-8 — awaited, done and no-bank tenders: tone and words', () => {
  const card = ledger([SEANCE(5000)], [payment(7, 5000)], [alloc(7, 'L1', 5000)], () => BADGE.pending).rows[0];
  assert.deepEqual([card.tone, card.bank.state, card.stateLabel], ['pending', 'awaited', 'Perçu le 26/12 · CB — attendu en banque']);
  const done = ledger([SEANCE(5000)], [payment(7, 5000)], [alloc(7, 'L1', 5000)], () => BADGE.done).rows[0];
  assert.deepEqual([done.tone, done.bank.state, done.stateLabel], ['done', 'done', 'Rapproché · CB']);
  const cash = ledger([SEANCE(5000)], [payment(7, 5000, [{ method: 'cash', amountCents: 5000 }])], [alloc(7, 'L1', 5000)], () => null).rows[0];
  assert.deepEqual([cash.tone, cash.bank.state, cash.stateLabel], ['done', 'none', 'Perçu le 26/12 · Espèces']);
});

test('rule 12 — everything collected but awaited by the bank: the closing line says how much; nothing awaited, it is unchanged', () => {
  const awaited = ledger([SEANCE(5000)], [payment(7, 5000)], [alloc(7, 'L1', 5000)], () => BADGE.pending).remaining;
  assert.deepEqual(awaited, { label: 'Tout est perçu · 50,00 € attendu en banque', amount: 0, tone: 'pending', settled: true });
  const plain = ledger([SEANCE(5000)], [payment(7, 5000)], [alloc(7, 'L1', 5000)]).remaining;
  assert.deepEqual(plain, { label: 'Tout est perçu', amount: 0, tone: 'done', settled: true });
  const owed = ledger([SEANCE(2000)], [payment(7, 2000)], [alloc(7, 'L1', 2000)], () => BADGE.pending).remaining;
  assert.deepEqual([owed.label, owed.amount, owed.settled], ['Reste à percevoir', 30, false]);
});

test('rule 15 — the source is always named: voucher with its reference, chèques-vacances, cheque number, payment link, mixed tenders', () => {
  const labelOf = (tenders, extra) => ledger([SEANCE(5000)], [payment(7, 5000, tenders, extra)], [alloc(7, 'L1', 5000)]).rows[0];
  assert.match(labelOf([{ method: 'prepaid', label: 'Bon cadeau BC-2412', amountCents: 5000 }], { source: 'prepaid:gift-vouchers' }).stateLabel, /· Bon cadeau BC-2412$/);
  assert.match(labelOf([{ method: 'holidayVoucher', amountCents: 5000 }]).stateLabel, /· Chèques-vacances$/i);
  assert.match(labelOf([{ method: 'cheque', chequeNumber: '1234', amountCents: 5000 }]).stateLabel, /· Chèque n° 1234$/);
  assert.match(labelOf([{ method: 'card', amountCents: 5000 }], { source: 'payment-link:9' }).stateLabel, /· lien de paiement$/);
  const mixed = labelOf([{ method: 'card', amountCents: 2000 }, { method: 'prepaid', label: 'Bon cadeau BC-2412', amountCents: 3000 }]);
  assert.match(mixed.stateLabel, /· CB \+ Bon cadeau BC-2412$/);
  assert.deepEqual(mixed.split.settlements[0].lines.map((l) => l.label.replace(/ /g, ' ')), ['CB 20,00 €', 'Bon cadeau BC-2412 30,00 €']);
});

test('a cancelled sale keeps its money visible: muted buckets, one row per payment received', () => {
  const buckets = [SEANCE(5000)];
  const out = buildVisitLedger({
    // date-literal-ok: the visit day, only used for the year
    booking: { date: '2026-12-26' }, document: { totals: { totalCents: 5000, paidCents: 5000, remainingCents: 0 }, document: { status: 'cancelled' } }, payments: [payment(7, 5000)], allocations: [alloc(7, 'L1', 5000)], buckets,
  });
  assert.deepEqual(out.rows.map((r) => [r.key, r.stateLabel.startsWith('Vente') || r.stateLabel.startsWith('Perçu')]), [['seance', true], ['payment-7', true]]);
});

test('rule 5 — 50 € paid by card, the bucket lowered to 40 € afterwards: Séance 40 € and a « Trop-perçu » 10 € naming the payment, the rows add up to what was received', () => {
  const lowered = bucket('seance', 'Séance', 4000, 4000, 'L1');
  const { rows } = ledger([lowered], [payment(7, 5000)], [alloc(7, 'L1', 4000)]);
  assert.deepEqual(rows.map((r) => [r.key, r.label, r.amountCents, r.tone]), [['seance', 'Séance', 4000, 'done'], ['overpayment-7', 'Trop-perçu', 1000, 'warning']]);
  assert.equal(rows[1].stateLabel, 'À rembourser');
  assert.match(rows[1].detail.lines[0], /10,00.€ perçus le 26\/12 · CB/);
  assert.equal(rows.reduce((sum, r) => sum + r.amountCents, 0), 5000);
});
