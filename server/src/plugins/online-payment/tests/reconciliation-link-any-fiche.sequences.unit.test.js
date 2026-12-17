// specs/accounting/reconciliation-link-any-fiche.md rule 8 (judged together across batches, « Défaire » of any credit that took part)
// and rule 18 — a bounded generative harness over every bucket: seeded random sequences of links (one to three credits per batch,
// bank or Mollie, fee 0 or 35, covering or short, in or out of the period, three ways to reach the link), « Défaire » of any credit and
// the redo of what was undone. After EVERY step: the preview says « couvert » exactly when the write marks the row perçue, what is linked
// is what is stored, « Défaire » of the last batch gives the previous state back, no row stays perçue with money missing, and a credit the
// row fully explains raises no gap. A failure prints its seed: `SEQ_SEED=<n> node --test <this file>` replays it alone.
// Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, row, addReservation, credit } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

const RUNS = Number(process.env.SEQ_RUNS) || 320;
const FIRST_SEED = Number(process.env.SEQ_SEED || process.env.SEQ_FIRST) || 20261209;
const SEEDS = process.env.SEQ_SEED ? [FIRST_SEED] : Array.from({ length: RUNS }, (_, n) => FIRST_SEED + n);
const EXPECTED = 100000;
const REF = 'REF T19274230.2611.01';
const FLAG = { deposit: 'depositPaid', balance: 'balancePaid', complement: 'complementPaid', endOfStayComplement: 'endOfStayComplementPaid' };
const IN = { due: dayAt(-21), startDate: dayAt(-23), endDate: dayAt(-20) };
const OUT = { due: dayAt(-101), startDate: dayAt(-153), endDate: dayAt(-150) };
// One Mollie payment: its gross and what Mollie holds back (the reserve) — gross 1400 holds 280, 50000 holds 10000, 100000 holds 20000.
const PAYMENTS = [[1400, 280], [50000, 10000], [100000, 20000]];
const BANK_CENTS = [98600, 90000, 50000, 40000, 100000, 30000, 60000, 20000];

const BUCKETS = {
  deposit: (dates) => ({ ledgerKey: 'deposit', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 1000, balanceAmount: 0, depositDueDate: dates.due, startDate: dates.startDate, endDate: dates.endDate }) }),
  balance: (dates) => ({ ledgerKey: 'balance', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 1000, balanceDueDate: dates.due, startDate: dates.startDate, endDate: dates.endDate }) }),
  complement: (dates) => ({ ledgerKey: 'complement', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, complementAmount: 1000, startDate: dates.startDate, endDate: dates.endDate }) }),
  endOfStayComplement: (dates) => ({ ledgerKey: 'endOfStayComplement', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, endOfStayComplementAmount: 1000, startDate: dates.startDate, endDate: dates.endDate }) }),
  installment: (dates) => {
    const id = addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, startDate: dates.startDate, endDate: dates.endDate });
    sdk.coreModule('installmentsModel').buildModel(db).replacePlan(id, [{ number: 1, dueDate: dates.due, amountCents: EXPECTED }], EXPECTED);
    return { ledgerKey: 'installment-1', id };
  },
};

// mulberry32: the whole run hangs on its seed.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function run(seed) {
  const rand = rng(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const log = [];
  const problems = [];
  const bucket = pick(Object.keys(BUCKETS));
  const where = pick(['in', 'out']);
  const fee = pick([0, 35]);
  const [gross, reserve] = pick(PAYMENTS);
  const mDays = where === 'in' ? 19 : 100;
  reset();
  db.prepare('DELETE FROM reservation_installments WHERE reservationId >= 100').run();
  createSettlementsModel(db).store(
    { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: gross - reserve - fee, costsCents: fee, reserveHeldCents: reserve, reserveReleasedCents: 0, source: 'balance' },
    [{ id: 'tr_abc', kind: 'immediate', amountCents: gross - reserve - fee, grossCents: gross, reserveCents: reserve, feeCents: fee, paidAt: `${dayAt(where === 'in' ? -20 : -104)}T10:00:00Z`, description: 'x', splitId: null }]);
  const { id, ledgerKey } = BUCKETS[bucket](where === 'in' ? IN : OUT);
  const ctx = build({ startDate: dayAt(where === 'in' ? -60 : -140) });
  const pool = new Map();
  pool.set('m1', { kind: 'mollie', cents: gross - reserve - fee, row: mollieCredit('m1', gross - reserve - fee, mDays, { reference: REF }) });
  if (rand() < 0.4) { const c = pick([EXPECTED - gross, 9000, 30000]); pool.set('m2', { kind: 'mollie', cents: c, row: mollieCredit('m2', c, mDays - 1, { reference: 'REF T99999999.2611.01' }) }); }
  ['b1', 'b2'].forEach((name, n) => { if (n === 0 || rand() < 0.6) { const c = pick(BANK_CENTS); pool.set(name, { kind: 'bank', cents: c, row: credit(name, c, { settledAt: `${dayAt(-mDays + 1 + n)}T10:00:00Z` }) }); } });
  ctx.transactions.upsertMany([...pool.values()].map((c) => c.row), { bankAccountId: 'acc-1' });
  const controller = ctx.controller;
  const header = `seed ${seed} ${bucket} ${where} fee${fee} payment ${gross}/${reserve} pool ${[...pool].map(([k, c]) => `${k}=${c.cents}`).join(',')}`;

  const isPaid = () => (bucket === 'installment'
    ? Number(db.prepare('SELECT paid FROM reservation_installments WHERE reservationId = ? AND number = 1').get(id).paid) === 1
    : Number(row(id)[FLAG[ledgerKey]]) === 1);
  const linesOfRow = () => db.prepare('SELECT transactionId, ledgerKey, amountCents FROM bank_reconciliation_lines WHERE reservationId = ? ORDER BY transactionId, ledgerKey, amountCents').all(id);
  const sum = (lines) => lines.reduce((t, l) => t + l.amountCents, 0);
  const grossAttached = () => db.prepare("SELECT COALESCE(SUM(grossCents), 0) AS g FROM mollie_payment_splits WHERE sourceType = 'manual' AND reservationId = ? AND ledgerKey = ?").get(id, ledgerKey).g;
  const bankOnRow = () => sum(linesOfRow().filter((l) => l.ledgerKey === ledgerKey));
  const everyItem = () => ['todo', 'done', 'waiting'].flatMap((view) => controller.list({ view }).body.items).filter((i) => i.reservation.id === id);
  const snapshot = () => ({ paid: isPaid(), lines: linesOfRow(), splits: grossAttached(), items: everyItem().map((i) => `${i.key}:${i.state}:${i.expectedCents}`).sort() });
  const linked = () => new Set(linesOfRow().map((l) => l.transactionId));
  const fail = (step, what) => problems.push(`${header}\n  step ${step} [${log[log.length - 1] || ''}]: ${what}\n  log: ${log.join(' | ')}`);

  const stack = [];
  let markedBy = new Set();
  const steps = 3 + Math.floor(rand() * 5);
  for (let step = 1; step <= steps && problems.length === 0; step += 1) {
    const linkedNow = linked();
    const free = [...pool.keys()].filter((k) => !linkedNow.has(k));
    const undo = linkedNow.size > 0 && (free.length === 0 || rand() < 0.3);
    if (undo) {
      const txId = pick([...linkedNow].sort());
      const before = snapshot();
      const answer = controller.undo({ transactionId: txId, user: USER });
      log.push(`undo ${txId} -> ${answer.status}`);
      const after = snapshot();
      if (answer.status !== 200) { if (JSON.stringify(before) !== JSON.stringify(after)) fail(step, 'a refused undo changed the state'); continue; }
      const removed = sum(before.lines.filter((l) => l.transactionId === txId));
      if (sum(after.lines) !== sum(before.lines) - removed || after.lines.some((l) => l.transactionId === txId)) fail(step, `undo of ${txId} left its lines: ${JSON.stringify(after.lines)}`);
      if (before.paid && markedBy.has(txId) && after.paid) fail(step, `undo of ${txId}, which took part in marking the row, left the row perçue`);
      const top = stack[stack.length - 1];
      if (top && top.credits.length === 1 && top.credits[0] === txId) {
        stack.pop();
        // specs/accounting/reconciliation-assisted-matching.md rule 21: an undone link discards its pair, so a proposal that stood before the link no longer comes back as one (it reads as an open row, waiting or late).
        const unproposed = (state) => ({ ...state, items: state.items.map((i) => i.replace(/:(proposed|waiting|late):/, ':open:')).sort() });
        if (JSON.stringify(unproposed(after)) !== JSON.stringify(unproposed(top.before))) fail(step, `undo of the last batch did not restore the previous state\n  before ${JSON.stringify(top.before)}\n  after  ${JSON.stringify(after)}`);
      } else stack.length = 0;
      if (!after.paid) markedBy = new Set();
    } else {
      const size = Math.min(free.length, 1 + Math.floor(rand() * 3));
      const batch = free.slice().sort(() => rand() - 0.5).slice(0, size);
      const path = pick(['pairs', 'receiptKeys', 'fifo']);
      const before = snapshot();
      let pv;
      if (path === 'pairs') pv = controller.previewAllocation({ pairs: batch.map((tx) => ({ transactionId: tx, reservationId: id, ledgerKey, amountCents: pool.get(tx).cents })) });
      else if (path === 'receiptKeys') pv = controller.previewAllocation({ transactionIds: batch, receiptKeys: [`${id}|${ledgerKey}`] });
      else pv = controller.previewAllocation({ reservationId: id, transactionIds: batch, ...(where === 'in' ? {} : { receiptKeys: [`${id}|${ledgerKey}`] }) });
      log.push(`link ${batch.join('+')} via ${path} valid=${pv.body.valid}`);
      if (!pv.body.valid || !(pv.body.pairs || []).length) {
        if (JSON.stringify(snapshot()) !== JSON.stringify(before)) fail(step, 'a preview changed the state');
        continue;
      }
      const mine = (pv.body.receipts || []).filter((r) => String(r.key).startsWith(`${id}|`));
      const answer = controller.linkBatch({ pairs: pv.body.pairs, user: USER });
      log.push(`-> ${answer.status} pairs ${JSON.stringify(pv.body.pairs.map((p) => [p.transactionId, p.ledgerKey, p.amountCents]))} receipts ${JSON.stringify(mine.map((r) => [String(r.key).split('|')[1], r.after]))}`);
      const after = snapshot();
      if (answer.status >= 400) { if (JSON.stringify(before) !== JSON.stringify(after)) fail(step, `a refused link (${answer.status}) changed the state`); continue; }
      const asked = pv.body.pairs.filter((p) => Number(p.reservationId) === id).reduce((t, p) => t + p.amountCents, 0);
      if (sum(after.lines) - sum(before.lines) !== asked) fail(step, `linked ${asked} but stored ${sum(after.lines) - sum(before.lines)}`);
      if (!before.paid && mine.length > 0) {
        const covered = mine.every((r) => r.after === 'covered');
        if (covered !== after.paid) fail(step, `preview ${covered ? 'couvert' : 'not couvert'} but the write left the row ${after.paid ? 'perçue' : 'due'}`);
      }
      // The reserve tranche is released later, by another credit: it takes no part in marking the row.
      if (!before.paid && after.paid) markedBy = new Set(linesOfRow().filter((l) => !l.ledgerKey.endsWith('#retenue')).map((l) => l.transactionId));
      stack.push({ before, credits: batch });
    }
    const now = snapshot();
    const money = bankOnRow() + grossAttached();
    if (now.paid && money < EXPECTED) fail(step, `row perçue with money missing: ${money} of ${EXPECTED}`);
    if (now.paid && money >= EXPECTED) {
      // A reserve released short of what Mollie held is a gap of its own, not of the row.
      const gaps = everyItem().filter((i) => i.isGap && !i.key.endsWith('#retenue'));
      if (gaps.length > 0) fail(step, `a credit the row fully explains raises a gap: ${JSON.stringify(gaps.map((g) => [g.key, g.state, g.expectedCents]))}`);
    }
  }
  return problems;
}

for (const seed of SEEDS) {
  test(`rule 18 — sequence seed ${seed}`, () => {
    const problems = run(seed);
    assert.deepEqual(problems, [], `failing seed ${seed} — replay with SEQ_SEED=${seed}\n${problems.join('\n')}`);
  });
}
