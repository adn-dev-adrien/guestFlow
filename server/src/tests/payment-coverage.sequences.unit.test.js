// specs/payments/fiche-payment-coverage.md rules 12-13 (loop 2 round 2, reservations-calendar-sas-c1 / -c2) — the payment-coverage DISPLAY, proved generatively.
//
// A bounded harness: seeded random sequences of payments and edits on a real stay (the real controllers, the real allocations), judged after EVERY step by the
// invariants the three earlier passes kept breaking one sibling at a time:
//   A. a forced-to-the-arrival line is never « paid » while the arrival complement is not collected; the accommodation and every pre-arrival line read paid once the pre-arrival money is in
//   B. « Reste à payer » 0 → every non-offered line reads paid, the accommodation included
//   C. a refund never tints a line (coverage unchanged by a refund)
//   D. Σ coverage ≤ Σ payments (the display never invents money)
//   E. the LIVE quote and the STORED summary read the same coverage for the same state
// Reproduce a failure with `COVERAGE_SEED=<seed> node --test server/src/tests/payment-coverage.sequences.unit.test.js` (the failing seed is in every message).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, fiche, mark, rowOf, ficheView, refund, register, inDays, NO_ACOMPTE, WITH_ACOMPTE, S, D, C, TODAY,
} = require('./moneyLedgerFixture');
const { liveQuote } = require('./ledgerFixture');
const extraSale = require('../utils/extraSale');
const settlements = require('../models/paymentSettlementsModel');
const { buildModel: buildInstallmentsModel } = require('../models/installmentsModel');
const { recordInstallmentPayment } = require('../utils/installmentPayment');
const { syncStay } = require('../utils/paymentAllocationsSync');

const RUNS = Number(process.env.COVERAGE_RUNS) || 400;
const BASE_SEED = process.env.COVERAGE_SEED ? Number(process.env.COVERAGE_SEED) : 20261209;
const ONLY = process.env.COVERAGE_SEED ? 1 : RUNS;

function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AMOUNTS = [25, 30, 40, 60, 100, 130.5];
const cents = (euros) => Math.round(Number(euros) * 100);
const cash = (amountCents) => ({ method: 'cash', amountCents, internal: false });
const card = (amountCents) => ({ method: 'card', amountCents, internal: false });
const tenders = (total) => (total > 200 ? [cash(Math.floor(total / 3)), card(total - Math.floor(total / 3))] : [card(total)]);

function scenarioOf(rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const chance = (p) => rand() < p;
  const count = Math.floor(rand() * 4);
  const lines = Array.from({ length: count }, (_, i) => ({
    customKey: `L${i}`, description: `L${i}`, amount: pick(AMOUNTS), offered: chance(0.15), inComplement: chance(0.35) ? 1 : 0,
  }));
  const discount = {};
  const kind = rand();
  if (kind < 0.2) Object.assign(discount, { discountPercent: pick([5, 10, 15]), discountTarget: pick(['extras', 'all']) });
  else if (kind < 0.4) Object.assign(discount, chance(0.5) ? { stayDiscountMode: 'percent', stayDiscountValue: pick([5, 10]) } : { stayDiscountMode: 'amount', stayDiscountValue: pick([20, 50]) });
  return { propertyId: chance(0.5) ? WITH_ACOMPTE : NO_ACOMPTE, lines, discount, lineDiscounts: lines.map(() => (chance(0.25) ? pick([5, 10, 20]) : 0)) };
}

const lineIdOf = (id, description) => {
  const found = db.prepare('SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND description = ?').get(id, description);
  return found ? found.lineId : null;
};

function readLines(summary) {
  return [...(summary.optionLines || []), ...(summary.resourceLines || [])].filter((line) => line.coverage);
}

const snapshot = (summary) => JSON.stringify([
  summary.accommodationCoverage && [summary.accommodationCoverage.state, summary.accommodationCoverage.settledCents],
  readLines(summary).map((line) => [line.title, line.coverage.state, line.coverage.settledCents]).sort(),
]);

function plan(id, rand) {
  const row = rowOf(id);
  const pre = cents(row.depositAmount) + cents(row.balanceAmount);
  if (pre < 400 || Number(row.depositPaid) === 1 || Number(row.balancePaid) === 1 || buildInstallmentsModel(db).listFor(id).length) return false;
  const parts = 2 + Math.floor(rand() * 2);
  const share = Math.floor(pre / parts / 100) * 100;
  const rows = Array.from({ length: parts }, (_, i) => ({
    number: i + 1, dueDate: TODAY, amountCents: i === parts - 1 ? pre - share * (parts - 1) : share,
  }));
  buildInstallmentsModel(db).replacePlan(id, rows, pre);
  return true;
}

function payInstallment(id, rand) {
  const model = buildInstallmentsModel(db);
  const open = model.listFor(id).filter((r) => Number(r.paid) !== 1);
  if (!open.length) return false;
  const target = open[Math.floor(rand() * open.length)];
  recordInstallmentPayment({ db }, { installmentId: target.id, paidDate: TODAY, method: 'transfer' });
  if (rand() < 0.4) db.prepare('UPDATE reservation_installments SET paidSplit = NULL WHERE id = ?').run(target.id);
  if (rand() < 0.4) {
    settlements.insert({
      reservationId: id, targetKind: 'installment', targetKey: target.id, paidDate: TODAY, dueCents: target.amountCents,
      parts: [{ kind: 'installment', key: target.id, amountCents: target.amountCents }],
      lines: tenders(target.amountCents),
    });
  }
  syncStay(db, id);
  return true;
}

function addNote(id, rand) {
  const noteId = 100 + Math.floor(rand() * 1000);
  const row = rowOf(id);
  const notes = JSON.parse(row.midStaySettledNotes || '[]');
  notes.push({ id: noteId, total: 40, paidDate: TODAY, paidCash: 0, items: [] });
  db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(JSON.stringify(notes), id);
  if (rand() < 0.5) {
    settlements.insert({
      reservationId: id, targetKind: 'midStayNote', targetKey: noteId, paidDate: TODAY, dueCents: 4000,
      parts: [{ kind: 'note', key: noteId, amountCents: 4000 }], lines: [cash(1000), card(3000)],
    });
  }
  syncStay(db, id);
  return true;
}

function doRefund(id, rand) {
  const lines = register(id).refundableLines.filter((l) => l.refundableTtc > 0);
  if (!lines.length) return false;
  const line = lines[Math.floor(rand() * lines.length)];
  const amount = Math.max(0.01, Math.round(line.refundableTtc * (0.1 + rand() * 0.4) * 100) / 100);
  return refund(id, [{ key: line.key, amountTtc: amount }]).statusCode === 201;
}

function lateDiscount(id, scenario, rand) {
  // A discount only ever lowers what is due (a raise would reopen a paid line: the oracle below judges settled stays).
  const candidates = scenario.lines.map((l, i) => ({ l, i })).filter(({ l, i }) => !l.offered && lineIdOf(id, l.description) && (scenario.lineDiscounts[i] || 0) + 5 < l.amount);
  if (!candidates.length) return false;
  const { l: line, i } = candidates[Math.floor(rand() * candidates.length)];
  const next = (scenario.lineDiscounts[i] || 0) + 5;
  const r = extraSale.changeLine(id, `custom:${lineIdOf(id, line.description)}`, { discount: { amount: next } });
  if (r.status === 200) scenario.lineDiscounts[i] = next;
  return r.status === 200;
}

const bucket = (id, body) => { const res = mark(id, body); if (process.env.COVERAGE_DEBUG === 'err' && res.statusCode !== 200) console.log('#DBG mark', JSON.stringify(body).slice(0, 80), JSON.stringify(res.body).slice(0, 200)); return res.statusCode === 200; };
function splitBucket(id, kind, rand) {
  const row = rowOf(id);
  const base = kind === 'balance' ? S : kind === 'complement' ? C : D;
  const amountField = { balance: 'balanceAmount', complement: 'complementAmount', deposit: 'depositAmount' }[kind];
  const total = cents(row[amountField]);
  if (rand() < 0.5 || total <= 0) return bucket(id, base);
  return bucket(id, { ...base, expectedAmountCents: total, tenders: tenders(total) });
}

// Weighted: a stay is mostly paid, now and then refunded or noted.
const ACTIONS = ['deposit', 'deposit', 'balance', 'balance', 'balance', 'complement', 'complement', 'complement', 'plan', 'plan', 'installment', 'installment', 'installment', 'installment', 'note', 'refund', 'refund', 'discount'];

function step(id, scenario, rand) {
  const row = rowOf(id);
  const action = ACTIONS[Math.floor(rand() * ACTIONS.length)];
  const hasPlan = buildInstallmentsModel(db).listFor(id).length > 0;
  switch (action) {
    case 'deposit': return { action, done: !hasPlan && Number(row.depositPaid) !== 1 && cents(row.depositAmount) > 0 && splitBucket(id, 'deposit', rand) };
    case 'balance': return { action, done: !hasPlan && Number(row.balancePaid) !== 1 && splitBucket(id, 'balance', rand) };
    case 'complement': return { action, done: Number(row.complementPaid) !== 1 && cents(row.complementAmount) > 0 && splitBucket(id, 'complement', rand) };
    case 'plan': return { action, done: plan(id, rand) };
    case 'installment': return { action, done: hasPlan && payInstallment(id, rand) };
    case 'note': return { action, done: addNote(id, rand) };
    case 'refund': return { action, done: doRefund(id, rand), refund: true };
    default: return { action, done: lateDiscount(id, scenario, rand) };
  }
}

function inputOf(scenario) {
  return { customOptions: scenario.lines.map((l) => ({ ...l })), ...scenario.discount, ...scenario.dates };
}

async function check(id, scenario, ctx, before) {
  if (process.env.COVERAGE_DEBUG === 'full') {
    const v = ficheView(id); const st = v.storedSummary;
    console.log(`#DBG step ${ctx.index} ${ctx.history.join('>')} remaining ${v.ledger.remaining} scenario ${JSON.stringify(scenario)}`);
    console.log('#DBG  acc', JSON.stringify(st.accommodationCoverage && [st.accommodationCoverage.state, st.accommodationCoverage.settledCents, st.accommodationCoverage.totalCents]));
    for (const l of readLines(st)) console.log('#DBG ', l.title, l.inComplement, l.offered, l.totalPrice, JSON.stringify([l.coverage.state, l.coverage.settledCents, l.coverage.totalCents]));
    console.log('#DBG  allocs', JSON.stringify(require('../models/ports/paymentLedger').create(db).allocations(id).map((a) => [a.paymentRef, a.lineRef, a.amountCents])));
  }
  const where = `seed ${ctx.seed} after step ${ctx.index} (${ctx.history.join(' > ')})`;
  const view = ficheView(id);
  const summary = view.storedSummary;
  const row = rowOf(id);
  const lines = readLines(summary);
  const all = [...lines, ...(summary.accommodationCoverage ? [{ title: 'accommodation', coverage: summary.accommodationCoverage }] : [])];
  const remaining = cents(view.ledger.remaining);
  const forcedUnpaid = Number(row.complementPaid) !== 1 && Number(row.endOfStayComplementPaid || 0) !== 1;
  const planned = buildInstallmentsModel(db).listFor(id);
  const preIn = planned.length
    ? planned.every((r) => Number(r.paid) === 1)
    : Number(row.balancePaid) === 1 && (cents(row.depositAmount) === 0 || Number(row.depositPaid) === 1);

  for (const line of lines) {
    if (line.offered) { assert.equal(line.coverage.state, 'offered', `${where}: ${line.title} offered`); continue; }
    if (Number(line.inComplement) === 1 && forcedUnpaid) assert.notEqual(line.coverage.state, 'paid', `A ${where}: ${line.title} (arrival) reads paid while the complement is not collected`);
    if (Number(line.inComplement) !== 1 && preIn) assert.equal(line.coverage.state, 'paid', `A ${where}: ${line.title} reads ${line.coverage.state} with the pre-arrival money in`);
    if (remaining === 0) assert.equal(line.coverage.state, 'paid', `B ${where}: ${line.title} reads ${line.coverage.state} with nothing left to pay`);
  }
  if (summary.accommodationCoverage) {
    if (preIn) assert.equal(summary.accommodationCoverage.state, 'paid', `A ${where}: accommodation reads ${summary.accommodationCoverage.state} with the pre-arrival money in`);
    if (remaining === 0) assert.equal(summary.accommodationCoverage.state, 'paid', `B ${where}: accommodation with nothing left to pay`);
  }
  const settled = all.reduce((sum, line) => sum + line.coverage.settledCents, 0);
  const received = (summary.payments || []).reduce((sum, p) => sum + p.amountCents, 0);
  assert.ok(settled <= received, `D ${where}: Σ coverage ${settled} > Σ payments ${received}`);
  if (before) assert.equal(snapshot(summary), before, `C ${where}: a refund tinted a line`);

  const live = await liveQuote(id, inputOf(scenario));
  const liveLines = readLines(live);
  const liveBy = new Map(liveLines.map((l) => [l.title, l.coverage]));
  for (const line of lines) {
    const other = liveBy.get(line.title);
    assert.ok(other, `E ${where}: live quote misses ${line.title}`);
    assert.deepEqual([other.state, other.settledCents, other.totalCents], [line.coverage.state, line.coverage.settledCents, line.coverage.totalCents], `E ${where}: ${line.title} live != stored`);
  }
  if (summary.accommodationCoverage && live.accommodationCoverage) {
    const a = summary.accommodationCoverage;
    const b = live.accommodationCoverage;
    assert.deepEqual([b.state, b.settledCents, b.totalCents], [a.state, a.settledCents, a.totalCents], `E ${where}: accommodation live != stored`);
  }
  return snapshot(summary);
}

test(`rules 12-13 — ${RUNS} seeded random payment sequences keep the coverage display sound after every step`, async () => {
  let judged = 0;
  const seen = {};
  const bump = (key) => { seen[key] = (seen[key] || 0) + 1; };
  for (let run = 0; run < ONLY; run += 1) {
    const seed = BASE_SEED + run;
    const rand = rngOf(seed);
    const scenario = scenarioOf(rand);
    // Two nights on a window of their own (the fixture's own weekly slots run past the five-year horizon in 400 runs).
    scenario.dates = { startDate: inDays(60 + 4 * run), endDate: inDays(62 + 4 * run) };
    let id;
    try {
      ({ id } = fiche(scenario.propertyId, 'direct', inputOf(scenario)));
    } catch (error) { bump('create-refused'); if (process.env.COVERAGE_DEBUG === 'err') console.log('#DBG create', String(error.message).slice(0, 160)); continue; }
    scenario.lineDiscounts.forEach((amount, i) => {
      if (amount && !scenario.lines[i].offered && lineIdOf(id, scenario.lines[i].description)) extraSale.changeLine(id, `custom:${lineIdOf(id, scenario.lines[i].description)}`, { discount: { amount } });
    });
    const ctx = { seed, index: 0, history: [] };
    await check(id, scenario, ctx);
    const steps = 2 + Math.floor(rand() * 7);
    for (let n = 1; n <= steps; n += 1) {
      const before = snapshot(ficheView(id).storedSummary);
      const result = step(id, scenario, rand);
      bump(`try-${result.action}`);
      if (!result.done) continue;
      ctx.index = n;
      ctx.history.push(result.action);
      bump(result.action);
      if (cents(ficheView(id).ledger.remaining) === 0) bump('fully-paid');
      if (scenario.discount.discountPercent) bump('legacy-discount');
      if (scenario.discount.stayDiscountValue) bump('stay-discount');
      if (scenario.lineDiscounts.some(Boolean)) bump('line-discount');
      if (scenario.lines.some((l) => l.offered)) bump('offered');
      if (scenario.lines.some((l) => l.inComplement)) bump('forced');
      await check(id, scenario, ctx, result.refund ? before : null);
      judged += 1;
    }
  }
  if (process.env.COVERAGE_DEBUG) console.log('#DBG seen', JSON.stringify(seen));
  assert.ok(judged >= (ONLY === 1 ? 0 : 400), `only ${judged} steps judged`);
});
