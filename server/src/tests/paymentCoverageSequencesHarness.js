// Shared generator of payment-coverage.sequences(.b/.c/.d).unit.test.js — NOT a test file (server-test-isolation rule 15: four files of at most 100 runs each, none imports the other — loop 2 round 4 suites-ci-e2: the two 200-run halves ran 59,98 s / 58,61 s on the CI runner against the 60 s cap).
// specs/payments/fiche-payment-coverage.md rules 12-13 (loop 2 round 2, reservations-calendar-sas-c1 / -c2) — the payment-coverage DISPLAY, proved generatively.
//
// A bounded harness: seeded random sequences of payments and edits on a real stay (the real controllers, the real allocations), judged after EVERY step by the
// invariants the three earlier passes kept breaking one sibling at a time:
//   A. a forced-to-the-arrival line is never « paid » while the arrival complement is not collected, a line collected at departure (sold during the stay) never while the end of stay is not collected;
//      the accommodation and every pre-arrival line read paid once the pre-arrival money is in
//   B. « Reste à payer » 0 → every non-offered line reads paid, the accommodation included
//   C. a refund never tints a line (coverage unchanged by a refund)
//   D. Σ coverage ≤ the money collected, read from the ledger's own rows (the display never invents money; a party corrected after a payment lowers the tax and nets it)
//   E. the LIVE quote and the STORED summary read the same coverage for the same state
// Reproduce a failure with `COVERAGE_SEED=<seed> node --test server/src/tests/payment-coverage.sequences.unit.test.js` (the failing seed is in every message; any seed, the second file included).
// `COVERAGE_BASE=<n>` explores another block of seeds, `COVERAGE_RUNS=<n>` changes the total (split over the four files).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const assert = require('node:assert/strict');
const {
  db, fiche, mark, rowOf, ficheView, refund, register, inDays, NO_ACOMPTE, WITH_ACOMPTE, S, D, C, TODAY, controller, respond, ADMIN,
} = require('./moneyLedgerFixture');
const { liveQuote } = require('./ledgerFixture');
const { PCT } = require('./touristTaxLoopFixture'); // the percentage-tax property: a child lowers its tourist tax (the per-person ones exempt children, so the tax never moves there)
const extraSale = require('../domains/reservations/utils/extraSale');
const settlements = require('../domains/payments/models/paymentSettlementsModel');
const { buildModel: buildInstallmentsModel } = require('../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../domains/payments/utils/installmentPayment');
const { syncStay } = require('../domains/payments/utils/paymentAllocationsSync');

const TOTAL_RUNS = Number(process.env.COVERAGE_RUNS) || 400;
const SINGLE = Boolean(process.env.COVERAGE_SEED);
const BASE_SEED = SINGLE ? Number(process.env.COVERAGE_SEED) : Number(process.env.COVERAGE_BASE) || 20261209;
// The runs [from, to) of each file start where the previous stops (four quarters); a pinned seed replays in the first file only.
const PARTS = ['a', 'b', 'c', 'd'];
const QUARTER = Math.ceil(TOTAL_RUNS / PARTS.length);
const share = (part) => {
  if (SINGLE) return { from: 0, to: part === 'a' ? 1 : 0 };
  const index = PARTS.indexOf(part);
  return { from: Math.min(TOTAL_RUNS, index * QUARTER), to: Math.min(TOTAL_RUNS, (index + 1) * QUARTER) };
};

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
// Two catalogue options on both properties: « Zebre » is booked, « Apero » is sold during the stay and sorts BEFORE it.
const zebre = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Zebre', 'per_stay', 100)").run().lastInsertRowid);
const apero = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Apero', 'per_stay', 25)").run().lastInsertRowid);
for (const propertyId of [NO_ACOMPTE, WITH_ACOMPTE, PCT]) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?), (?, ?)').run(propertyId, zebre, propertyId, apero);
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
  const booked = chance(0.3) ? [{ optionId: zebre, quantity: 1 }] : [];
  return { platform: pick(['direct', 'direct', 'CanalRev', 'CanalPlat', 'CanalOwner', 'CanalPropre']), taxInComplement: chance(0.4), started: chance(0.55), booked, sold: 0, children: 0, soldCustoms: [], soldApero: false, propertyId: pick([WITH_ACOMPTE, WITH_ACOMPTE, NO_ACOMPTE, PCT]), lines, discount, lineDiscounts: lines.map(() => (chance(0.25) ? pick([5, 10, 20]) : 0)) };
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

// A party corrected after money was collected (the solde is taken first when nothing was; a child added): the tourist tax falls, the next entry nets it (specs/accounting/accounting-books-the-money-collected.md rule 19; fiche-payment-coverage rule 15b). Only on a stay the other
// gestures have not edited (the save below rewrites the lines from the scenario) and not started (a started stay's dates are past).
async function addChild(id, scenario) {
  if (scenario.started || scenario.children || scenario.sold || scenario.soldApero || scenario.lineDiscounts.some(Boolean)) return false;
  const taxBefore = Number(rowOf(id).touristTaxTotal || 0);
  const collected = () => db.prepare("SELECT 1 FROM payment_allocations WHERE documentRef = ? AND kind = 'payment' AND amountCents > 0").get(`reservation:${id}`);
  if (!collected() && (buildInstallmentsModel(db).listFor(id).length || !bucket(id, S))) return false;
  const res = respond();
  await controller.update({ params: { id }, body: { ...scenario.body, ...inputOf(scenario), children: 1, forceOverpayment: true }, user: ADMIN }, res);
  if (res.statusCode !== 200) return false;
  scenario.children = 1;
  scenario.taxFell = Number(rowOf(id).touristTaxTotal || 0) < taxBefore;
  return true;
}

const bucket = (id, body) => mark(id, body).statusCode === 200;
function splitBucket(id, kind, rand) {
  const row = rowOf(id);
  const base = kind === 'balance' ? S : kind === 'complement' ? C : D;
  const amountField = { balance: 'balanceAmount', complement: 'complementAmount', deposit: 'depositAmount' }[kind];
  const total = cents(row[amountField]);
  if (rand() < 0.5 || total <= 0) return bucket(id, base);
  return bucket(id, { ...base, expectedAmountCents: total, tenders: tenders(total) });
}

// Weighted: a stay is mostly paid, now and then refunded or noted.
const ACTIONS = ['sell', 'sell', 'sell', 'sell', 'endOfStay', 'endOfStay', 'endOfStay', 'endOfStay', 'endOfStay', 'deposit', 'deposit', 'deposit', 'deposit', 'deposit', 'deposit', 'deposit', 'balance', 'balance', 'balance', 'balance', 'complement', 'complement', 'complement', 'complement', 'plan', 'plan', 'plan', 'plan', 'plan', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'installment', 'note', 'refund', 'refund', 'refund', 'refund', 'refund', 'refund', 'refund', 'refund', 'discount', 'discount', 'discount', 'discount', 'toDeparture', 'toDeparture', 'toDeparture', 'toDeparture', 'toDeparture', 'toDeparture', 'toDeparture', 'toDeparture', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party', 'party'];

// A sale during the stay: collected at departure, never forced to the arrival (`extraSale.sell` on a started stay). Only on a started stay.
function sellDuringStay(id, scenario, rand) {
  if (!scenario.started || scenario.sold >= 3 || Number(rowOf(id).checkOutDone) === 1) return false;
  const asOption = rand() < 0.5 && !scenario.soldApero;
  const item = asOption ? { articleRef: `option:${apero}`, quantity: 1 } : { articleRef: 'custom', label: `Sale${scenario.sold}`, amount: scenario.sold % 2 ? 30 : 25 };
  const result = extraSale.sell(id, [item], { now: new Date(`${scenario.dates.startDate}T18:00:00`) });
  if (result.status !== 200 && result.status !== 201) return false;
  if (asOption) scenario.soldApero = true;
  else scenario.soldCustoms.push({ customKey: item.label, description: item.label, amount: item.amount, offered: false, inComplement: 0 });
  scenario.sold += 1;
  return true;
}

// specs/accounting/accounting-books-the-money-collected.md rule 16 — a line forced to the arrival, then moved to the departure on a started stay:
// the arrival complement never files money on it (`extraSale.changeLine(…, { collectAt: 'departure' })` keeps `inComplement = 1`). A line the collected complement paid is refused
// (`LINE_PAID`, pricing-components rule 37), whichever way that money was filed: the gesture is tried in every state.
function moveToDeparture(id, scenario) {
  if (!scenario.started || Number(rowOf(id).checkOutDone) === 1) return false;
  const line = scenario.lines.find((l) => !l.offered && Number(l.inComplement) === 1 && !l.moved && lineIdOf(id, l.description));
  if (!line) return false;
  const result = extraSale.changeLine(id, `custom:${lineIdOf(id, line.description)}`, { collectAt: 'departure' }, { now: new Date(`${scenario.dates.startDate}T18:00:00`) });
  if (result.status === 409 && result.body.code === 'LINE_PAID') return true; // refused, nothing moved: the invariants judge the stay as it stands
  if (result.status !== 200) return false;
  line.moved = true;
  return true;
}

// The end of stay, in one bucket mark or paid split by methods; the stay is checked out first (a started stay only).
function payEndOfStay(id, scenario, rand) {
  const row = rowOf(id);
  if (!scenario.started || Number(row.endOfStayComplementPaid || 0) === 1) return false;
  db.prepare('UPDATE reservations SET checkOutDone = 1 WHERE id = ?').run(id);
  const total = cents(rowOf(id).endOfStayComplementAmount);
  if (total <= 0) return false;
  const base = { endOfStayComplementPaid: true, endOfStayComplementPaidDate: TODAY };
  return bucket(id, rand() < 0.5 ? base : { ...base, expectedAmountCents: total, tenders: tenders(total) });
}

async function step(id, scenario, rand) {
  const row = rowOf(id);
  const action = ACTIONS[Math.floor(rand() * ACTIONS.length)];
  const hasPlan = buildInstallmentsModel(db).listFor(id).length > 0;
  switch (action) {
    case 'sell': return { action, done: sellDuringStay(id, scenario, rand) };
    case 'toDeparture': return { action, done: moveToDeparture(id, scenario) };
    case 'party': return { action, done: await addChild(id, scenario) };
    case 'endOfStay': return { action, done: payEndOfStay(id, scenario, rand) };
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
  const options = [...scenario.booked, ...(scenario.soldApero ? [{ optionId: apero, quantity: 1 }] : [])];
  return { customOptions: [...scenario.lines, ...scenario.soldCustoms].map((l) => ({ ...l })), ...(options.length ? { options, selectedOptions: options } : {}), ...scenario.discount, ...scenario.dates, touristTaxInComplement: scenario.taxInComplement ? 1 : 0, ...(scenario.propertyId === PCT ? { adults: 2 } : {}), ...(scenario.children ? { children: scenario.children } : {}) };
}

async function check(id, scenario, ctx, before) {
  const where = `seed ${ctx.seed} after step ${ctx.index} (${ctx.history.join(' > ')})`;
  const view = ficheView(id);
  const summary = view.storedSummary;
  const row = rowOf(id);
  const lines = readLines(summary);
  const all = [...lines, ...(summary.accommodationCoverage ? [{ title: 'accommodation', coverage: summary.accommodationCoverage }] : [])];
  const remaining = cents(view.ledger.remaining);
  const endOfStayOpen = Number(row.endOfStayComplementPaid || 0) !== 1;
  const forcedUnpaid = Number(row.complementPaid) !== 1 && Number(row.endOfStayComplementPaid || 0) !== 1;
  const planned = buildInstallmentsModel(db).listFor(id);
  // A party corrected after the money came in may raise the price: the pre-arrival money then no longer pays the lodging whole (invariant B judges it).
  const preIn = !scenario.children && (planned.length
    ? planned.every((r) => Number(r.paid) === 1)
    : Number(row.balancePaid) === 1 && (cents(row.depositAmount) === 0 || Number(row.depositPaid) === 1));

  for (const line of lines) {
    if (line.offered) { assert.equal(line.coverage.state, 'offered', `${where}: ${line.title} offered`); continue; }
    const atDeparture = line.collectAt === 'departure';
    if (atDeparture && endOfStayOpen) assert.notEqual(line.coverage.state, 'paid', `A ${where}: ${line.title} (departure) reads paid while the end of stay is not collected`);
    if (!atDeparture && Number(line.inComplement) === 1 && forcedUnpaid) assert.notEqual(line.coverage.state, 'paid', `A ${where}: ${line.title} (arrival) reads paid while the complement is not collected`);
    if (!atDeparture && Number(line.inComplement) !== 1 && preIn) assert.equal(line.coverage.state, 'paid', `A ${where}: ${line.title} reads ${line.coverage.state} with the pre-arrival money in`);
    if (remaining === 0) assert.equal(line.coverage.state, 'paid', `B ${where}: ${line.title} reads ${line.coverage.state} with nothing left to pay`);
  }
  if (summary.accommodationCoverage) {
    if (preIn) assert.equal(summary.accommodationCoverage.state, 'paid', `A ${where}: accommodation reads ${summary.accommodationCoverage.state} with the pre-arrival money in`);
    if (remaining === 0) assert.equal(summary.accommodationCoverage.state, 'paid', `B ${where}: accommodation with nothing left to pay`);
  }
  const settled = all.reduce((sum, line) => sum + line.coverage.settledCents, 0);
  const received = Number(db.prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM payment_allocations WHERE documentRef = ? AND kind = 'payment'").get(`reservation:${id}`).cents);
  assert.ok(settled <= received, `D ${where}: Σ coverage ${settled} > the money collected ${received}`);
  const chips = (summary.payments || []).reduce((sum, p) => sum + p.amountCents, 0);
  assert.ok(chips <= received, `D ${where}: the payment chips add up to ${chips}, more than the money collected ${received}`);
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

// One part of the seeded runs: part 'a' = the first quarter (and any pinned seed), 'b', 'c', 'd' the next ones.
async function runSequences(part, { seeds = null } = {}) {
  const { from, to } = seeds ? { from: 0, to: seeds.length } : share(part);
  if (to <= from) return;
  let judged = 0;
  const seen = {};
  const bump = (key) => { seen[key] = (seen[key] || 0) + 1; };
  for (let run = from; run < to; run += 1) {
    const seed = seeds ? seeds[run] : BASE_SEED + run;
    const rand = rngOf(seed);
    const scenario = scenarioOf(rand);
    // Two nights on a window of their own (the fixture's own weekly slots run past the five-year horizon in 400 runs).
    scenario.dates = { startDate: inDays(60 + 4 * run), endDate: inDays(62 + 4 * run) };
    let id;
    try {
      ({ id, body: scenario.body } = fiche(scenario.propertyId, scenario.platform, inputOf(scenario)));
    } catch { bump('create-refused'); continue; }
    if (scenario.started) {
      // A stay under way: the dates move into the past once created (creation refuses them), the guest is checked in.
      scenario.dates = { startDate: inDays(-2), endDate: TODAY };
      db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, checkInDone = 1 WHERE id = ?').run(scenario.dates.startDate, scenario.dates.endDate, id);
    }
    scenario.lineDiscounts.forEach((amount, i) => {
      if (amount && !scenario.lines[i].offered && lineIdOf(id, scenario.lines[i].description)) extraSale.changeLine(id, `custom:${lineIdOf(id, scenario.lines[i].description)}`, { discount: { amount } });
    });
    if (scenario.started && rand() < 0.7) sellDuringStay(id, scenario, rand);
    const ctx = { seed, index: 0, history: [] };
    await check(id, scenario, ctx);
    const steps = 2 + Math.floor(rand() * 7);
    for (let n = 1; n <= steps; n += 1) {
      const before = snapshot(ficheView(id).storedSummary);
      const result = await step(id, scenario, rand);
      if (!result.done) continue;
      if (result.action === 'party' && scenario.taxFell) bump('party-tax-fall');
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
  const runs = to - from;
  if (!SINGLE && !seeds) {
    // The harness must really explore (floors scale to the run count: 1 % of the runs, at least once per file — four files of 100 runs, so a block of seeds that draws a family rarely still passes): every family of the brief is exercised, a good share of the stays end fully paid, and few creations are refused.
    const floor = Math.max(1, Math.ceil(runs * 0.01));
    // A stay refused at creation judges no step: the floor of judged steps is the stays that were created.
    assert.ok(judged >= runs - (seen['create-refused'] || 0), `only ${judged} steps judged for ${runs - (seen['create-refused'] || 0)} created stays`);
    for (const family of ['deposit', 'balance', 'complement', 'plan', 'installment', 'note', 'refund', 'discount', 'sell', 'endOfStay', 'fully-paid', 'legacy-discount', 'stay-discount', 'line-discount', 'offered', 'forced', 'toDeparture', 'party', 'party-tax-fall']) {
      assert.ok((seen[family] || 0) >= floor, `the generator barely exercises « ${family} » (${seen[family] || 0})`);
    }
    assert.ok((seen['create-refused'] || 0) < runs / 4, `${seen['create-refused']} stays refused at creation`);
  }
}

module.exports = { runSequences, share, TOTAL_RUNS };
