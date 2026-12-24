// specs/payments/cheque-planned-bank-date.md rule 10 — the reopened SAS, fed the very bodies the screen sends. `cheque-reopen-bodies.json`
// is the contract of both sides: the client suite renders the dialog on `cheques` / `recapCheque` and pins `body`.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('../../../tests/chequeSasExportFixture');
const CASES = require('./cheque-reopen-bodies.json');

if (fixture.db) {
  const {
    db, planned, cheque, settlements, arrive, depart, opened, arrivingToday, row,
  } = fixture;
  const sas = require('../controller');

  const dated = (block) => (block ? { plannedBankDate: planned, ...block } : block);
  const served = (name) => Object.fromEntries(Object.entries(CASES[name].cheques).map(([k, v]) => [k, dated(v)]));
  const preview = (handler, id, body) => {
    const res = { status() { return this; }, json(b) { this.body = b; return this; } };
    handler({ params: { id: String(id) }, body, query: {}, user: { id: 1, role: 'admin' } }, res);
    return res.body;
  };
  const chequesOf = (id) => settlements.listFor(id).filter((s) => s.tenders.some((t) => t.method === 'cheque'))
    .map((s) => [s.id, s.paidDate, s.dueCents, s.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate])]);
  const cardCents = (id) => settlements.listFor(id).flatMap((s) => s.tenders).filter((t) => t.method === 'card').map((t) => t.amountCents);
  const commit = (send, id, name, draft) => {
    const res = send(id, { ...draft, ...CASES[name].body });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.warning, null, JSON.stringify(res.body.warning));
  };

  const departedByCheque = () => {
    const id = arrivingToday();
    assert.equal(arrive(id, { arrivalPaymentMode: 'defer' }).statusCode, 200);
    assert.equal(depart(id, { complementsCheque: cheque }).statusCode, 200);
    return id;
  };
  const arrivedByOneCheque = () => {
    const id = arrivingToday();
    assert.equal(arrive(id, { arrivalPaymentCheque: cheque }).statusCode, 200);
    return id;
  };

  for (const [name, draft] of [['departureUnchanged', {}], ['departureAddedByCard', { cleaningCharged: true }], ['departureAddedNotAnswered', { cleaningCharged: true }]]) {
    test(`check-out, ${name}: what is served, and the cheque left as it is`, () => {
      const id = departedByCheque();
      assert.deepEqual(opened(id, 'departure').cheques, served(name));
      assert.deepEqual(preview(sas.previewDeparture, id, { storedLines: [], ...draft }).cheque, dated(CASES[name].recapCheque));
      const before = chequesOf(id);
      commit(depart, id, name, draft);
      assert.deepEqual(chequesOf(id), before);
      // The added money is a new bucket: an ordinary card payment, no settlement line.
      assert.deepEqual(cardCents(id), []);
      assert.equal(row(id).endOfStayComplementPaid, 1 * (name === 'departureAddedByCard'));
      assert.equal(row(id).complementPaid, 1);
    });
  }

  // What the fiche leaves when 20,00 € are added to a complement already paid.
  const raiseComplement = (id) => {
    const columns = db.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name).filter((c) => c !== 'id');
    db.prepare(`INSERT INTO reservation_custom_options (${columns}) SELECT ${columns.map((c) => (c === 'amount' ? 20 : c === 'lineId' ? 'NULL' : c))}
      FROM reservation_custom_options WHERE reservationId = ?`).run(id);
    db.prepare('UPDATE reservations SET complementAmount = 50 WHERE id = ?').run(id);
  };

  for (const [name, raised] of [['arrivalOneCheque', false], ['arrivalAddedByCard', true]]) {
    test(`check-in, ${name}: what is served, and the cheque left as it is`, () => {
      const id = arrivedByOneCheque();
      if (raised) raiseComplement(id);
      const draft = {};
      assert.deepEqual(opened(id, 'arrival').cheques, served(name));
      const recap = preview(sas.previewArrival, id, draft);
      assert.deepEqual(recap.cheque, dated(CASES[name].recapCheque));
      assert.equal(recap.unifiable, false);
      const before = [chequesOf(id), row(id).balancePaid];
      commit(arrive, id, name, draft);
      assert.deepEqual([chequesOf(id), row(id).balancePaid], before);
      assert.deepEqual(cardCents(id), raised ? [2000] : []);
      assert.equal(row(id).complementPaid, 1);
      assert.equal(row(id).complementAmount, name === 'arrivalAddedByCard' ? 50 : 30);
    });
  }
}
