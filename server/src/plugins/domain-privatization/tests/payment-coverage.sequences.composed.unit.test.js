// specs/payments/fiche-payment-coverage.md rules 14-15 (loop 2 round 2) — the generative harness of `payment-coverage.sequences.unit.test.js`, on a COMPOSED stay: one article sold on one or both properties is
// one stored line each; seeded random bucket payments (acompte, solde, complement) are judged after every step — a line forced to the arrival never reads paid while the complement is not collected,
// « Reste à payer » 0 → every non-offered line reads paid, Σ coverage ≤ Σ payments, and the LIVE quote reads the same coverage as the STORED summary, line by line.
// Reproduce a failure with `COVERAGE_SEED=<seed>`; the failing seed is in every message.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const rc = require('../../../controllers/reservationsController');
  const { db } = fx;
  fx.install();

  const RUNS = Number(process.env.COVERAGE_RUNS) || 60;
  const BASE_SEED = process.env.COVERAGE_SEED ? Number(process.env.COVERAGE_SEED) : 20261210;
  const ONLY = process.env.COVERAGE_SEED ? 1 : RUNS;
  const rngOf = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const call = async (fn, req) => {
    const res = fx.fakeRes();
    await fn({ query: {}, user: { email: 'admin@example.test' }, ...req }, res);
    return res;
  };
  const cents = (euros) => Math.round(Number(euros) * 100);
  const multi = { ...fx.FULL.stayComposition, mode: 'multi' };
  const today = fx.inDays(0);

  const linesOf = (view) => [...(view.optionLines || []), ...(view.resourceLines || [])].filter((line) => line.coverage);

  async function judge(stayId, where, dates, options) {
    const stored = (await call(rc.getById, { params: { id: stayId } })).body;
    const summary = stored.storedSummary || stored.summary || stored.pricingSummary;
    assert.ok(summary, `${where}: the fiche carries a stored summary`);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stayId);
    const remaining = cents(stored.ledger.remaining);
    const lines = linesOf(summary);
    const forcedUnpaid = Number(row.complementPaid) !== 1;
    for (const line of lines) {
      if (line.offered) continue;
      if (Number(line.inComplement) === 1 && forcedUnpaid) assert.notEqual(line.coverage.state, 'paid', `A ${where}: ${line.title} (arrival) reads paid while the complement is not collected`);
      if (remaining === 0) assert.equal(line.coverage.state, 'paid', `B ${where}: ${line.title} reads ${line.coverage.state} with nothing left to pay`);
    }
    if (summary.accommodationCoverage && remaining === 0) assert.equal(summary.accommodationCoverage.state, 'paid', `B ${where}: accommodation`);
    const settled = [...lines.map((l) => l.coverage), ...(summary.accommodationCoverage ? [summary.accommodationCoverage] : [])].reduce((sum, c) => sum + c.settledCents, 0);
    assert.ok(settled <= (summary.payments || []).reduce((sum, p) => sum + p.amountCents, 0), `D ${where}: Σ coverage above Σ payments`);
    const live = await call(rc.calculatePrice, { body: { ...fx.body({ startDate: dates.startDate, endDate: dates.endDate, stayComposition: multi, options, selectedOptions: options }), reservationId: stayId } });
    assert.equal(live.statusCode, 200, `${where}: ${JSON.stringify(live.body).slice(0, 200)}`);
    const liveBy = new Map(linesOf(live.body).filter((line) => line.lineRef).map((line) => [line.lineRef, line]));
    for (const line of lines) {
      const other = liveBy.get(line.lineRef);
      assert.ok(other, `E ${where}: live quote misses ${line.title} (${line.lineRef})`);
      assert.deepEqual([other.coverage.state, other.coverage.settledCents], [line.coverage.state, line.coverage.settledCents], `E ${where}: ${line.title} (${line.lineRef}) live != stored`);
    }
  }

  test(`rules 14-15 — ${RUNS} seeded random payment sequences on composed stays keep the coverage display sound after every step`, async () => {
    let judged = 0;
    for (let run = 0; run < ONLY; run += 1) {
      const seed = BASE_SEED + run;
      const rand = rngOf(seed);
      const count = 1 + Math.floor(rand() * 3);
      const options = [];
      for (let i = 0; i < count; i += 1) {
        const id = Number(db.prepare('INSERT INTO options (title, priceType, price) VALUES (?, ?, ?)').run(`Art${seed}-${i}`, 'per_stay', [20, 35, 40, 60][Math.floor(rand() * 4)]).lastInsertRowid);
        db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(id, id);
        const where = rand();
        const forced = rand() < 0.35 ? 1 : 0;
        if (where < 0.7) options.push({ optionId: id, quantity: 1, propertyId: 1, inComplement: forced });
        if (where > 0.3) options.push({ optionId: id, quantity: 1, propertyId: 2, inComplement: forced });
      }
      const dates = { startDate: fx.inDays(200 + 4 * run), endDate: fx.inDays(202 + 4 * run) };
      const created = await call(rc.create, { body: fx.body({ ...dates, stayComposition: multi, options }) });
      if (created.statusCode !== 200) continue;
      const stayId = created.body.id || created.body.data.id;
      const history = [];
      await judge(stayId, `seed ${seed} created`, dates, options);
      for (let n = 0; n < 1 + Math.floor(rand() * 4); n += 1) {
        const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stayId);
        const kind = ['deposit', 'balance', 'complement'][Math.floor(rand() * 3)];
        const done = { deposit: [Number(row.depositPaid) !== 1 && cents(row.depositAmount) > 0, { depositPaid: true, depositPaidDate: today }],
          balance: [Number(row.balancePaid) !== 1, { balancePaid: true, balancePaidDate: today }],
          complement: [Number(row.complementPaid) !== 1 && cents(row.complementAmount) > 0, { complementPaid: true, complementPaidDate: today }] }[kind];
        if (!done[0]) continue;
        const res = await call(rc.updatePayment, { params: { id: stayId }, body: done[1] });
        if (res.statusCode !== 200) continue;
        history.push(kind);
        judged += 1;
        await judge(stayId, `seed ${seed} after ${history.join(' > ')}`, dates, options);
      }
    }
    if (ONLY > 1) assert.ok(judged >= 40, `only ${judged} steps judged`);
  });
}
