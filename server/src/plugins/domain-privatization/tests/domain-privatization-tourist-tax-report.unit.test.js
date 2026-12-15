// specs/reservations/domain-privatization.md rules 19, 19bis — the tourist-tax report lists a privatization as one row per occupied property
// (each with its people and its share of the stay's amount, the rounding remainder on the last row), the property filter reads those rows,
// and « Déclaré » is kept per property row: ticking one leaves the others undeclared.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, respond, NO_ACOMPTE, WITH_ACOMPTE, S, fiche, pay,
} = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const financeController = require('../../../domains/finance/controllers/financeController');
  const reportController = require('../../../domains/finance/controllers/touristTaxReportController');
  const plugin = require('../index');

  const ID = 'domain-privatization';

  function privatizedStay(parts) {
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 4 });
    pay(stay.id, S);
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(stay.id);
    const insert = db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies, touristTax) VALUES (?, ?, ?, ?, ?, ?, ?)');
    parts.forEach((p) => insert.run(stay.id, p.propertyId, p.occupied === false ? 0 : 1, p.adults, p.children || 0, 0, p.tax));
    return { id: stay.id, month: addDaysToIsoDate(stay.body.endDate, -1).slice(0, 7) };
  }

  const byProperty = (data, id) => Object.fromEntries(data.stays.filter((r) => r.reservationId === id).map((r) => [r.propertyId, r]));

  function read(query, t, month) {
    t.mock.timers.reset();
    const next = new Date(`${month}-01T12:00:00`);
    next.setMonth(next.getMonth() + 1);
    next.setDate(10);
    t.mock.timers.enable({ apis: ['Date'], now: next.getTime() });
    const res = respond();
    reportController.getReport({ query: { period: 'month', month, ...query } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body;
  }

  function tick(id, body) {
    const res = respond();
    financeController.setTouristTaxDeclared({ params: { reservationId: id }, body: { declared: true, ...body } }, res);
    return res;
  }

  let wired = false;
  test.beforeEach(() => {
    if (wired) return;
    wired = true;
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
  });

  test('rule 19 — a privatization is one row per occupied property, the stay\'s amount spread by the stored shares, remainder on the last', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 3, children: 1, tax: 3 },
      { propertyId: WITH_ACOMPTE, adults: 1, tax: 1 },
    ]);
    const data = read({}, t, month);
    const rows = byProperty(data, id);
    assert.deepEqual(Object.keys(rows).map(Number).sort(), [NO_ACOMPTE, WITH_ACOMPTE]);
    assert.equal(rows[NO_ACOMPTE].key, `${id}-${NO_ACOMPTE}`);
    assert.deepEqual([rows[NO_ACOMPTE].taxedPersons, rows[NO_ACOMPTE].exemptPersons], [3, 1]);
    assert.deepEqual([rows[WITH_ACOMPTE].taxedPersons, rows[WITH_ACOMPTE].exemptPersons], [1, 0]);
    assert.equal(Math.round((rows[NO_ACOMPTE].taxAmount + rows[WITH_ACOMPTE].taxAmount) * 100), 960, 'Σ rows = the stay\'s amount: 4 adults × 2 nights × 1,20 €');
    assert.equal(rows[NO_ACOMPTE].taxAmount, 7.2);
    assert.equal(rows[WITH_ACOMPTE].taxAmount, 2.4);
  });

  test('rule 19 — the property filter reads the expanded rows: one property keeps only its own share', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 3, tax: 3 },
      { propertyId: WITH_ACOMPTE, adults: 1, tax: 1 },
    ]);
    const data = read({ propertyId: String(WITH_ACOMPTE) }, t, month);
    const rows = data.stays.filter((r) => r.reservationId === id);
    assert.deepEqual(rows.map((r) => r.propertyId), [WITH_ACOMPTE]);
    assert.equal(rows[0].taxAmount, 2.4);
  });

  test('rule 19 — the rounding remainder lands on the last row, and Σ rows stays the stay\'s amount to the cent', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 1, tax: 1 },
      { propertyId: WITH_ACOMPTE, adults: 1, tax: 1 },
      { propertyId: 7, adults: 2, tax: 1 },
    ]);
    const data = read({}, t, month);
    const rows = data.stays.filter((r) => r.reservationId === id);
    assert.equal(rows.length, 3);
    assert.equal(Math.round(rows.reduce((s, r) => s + r.taxAmount, 0) * 100), 960);
  });

  test('rule 19 — a property the event only closes has no row; an ordinary stay is untouched', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 4, tax: 4 },
      { propertyId: WITH_ACOMPTE, occupied: false, adults: 0, tax: 0 },
    ]);
    const plain = fiche(WITH_ACOMPTE, 'direct', { adults: 2 });
    pay(plain.id, S);
    const data = read({}, t, month);
    assert.deepEqual(data.stays.filter((r) => r.reservationId === id).map((r) => r.propertyId), [NO_ACOMPTE]);
    const own = data.stays.filter((r) => r.reservationId === plain.id);
    assert.ok(own.every((r) => r.key === String(plain.id)));
  });

  test('rule 19bis — « Déclaré » is per property row: declaring one leaves the other undeclared', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 3, tax: 3 },
      { propertyId: WITH_ACOMPTE, adults: 1, tax: 1 },
    ]);
    read({}, t, month);
    const res = tick(id, { propertyId: NO_ACOMPTE });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok(res.body.declaredAt);
    assert.deepEqual([byProperty(read({}, t, month), id)[NO_ACOMPTE].declared, byProperty(read({}, t, month), id)[WITH_ACOMPTE].declared], [true, false]);
    assert.equal(db.prepare('SELECT touristTaxDeclaredAt AS at FROM reservations WHERE id = ?').get(id).at, null, 'the fiche-wide flag is untouched');
    assert.deepEqual(read({ declaration: 'todo' }, t, month).stays.filter((r) => r.reservationId === id).map((r) => r.propertyId), [WITH_ACOMPTE]);

    const undo = tick(id, { propertyId: NO_ACOMPTE, declared: false });
    assert.equal(undo.body.declaredAt, null);
    assert.ok(Object.values(byProperty(read({}, t, month), id)).every((r) => !r.declared));
  });

  test('rule 19bis — « Marquer le logement déclaré » ticks only that property\'s row of a privatization', (t) => {
    const { id, month } = privatizedStay([
      { propertyId: NO_ACOMPTE, adults: 3, tax: 3 },
      { propertyId: WITH_ACOMPTE, adults: 1, tax: 1 },
    ]);
    read({}, t, month);
    const res = respond();
    reportController.declareProperty({ params: { propertyId: String(WITH_ACOMPTE) }, query: { period: 'month', month } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const rows = byProperty(read({}, t, month), id);
    assert.deepEqual([rows[NO_ACOMPTE].declared, rows[WITH_ACOMPTE].declared], [false, true]);
  });

  test('rule 19bis — a row the stay does not have is refused', (t) => {
    const { id, month } = privatizedStay([{ propertyId: NO_ACOMPTE, adults: 4, tax: 4 }]);
    read({}, t, month);
    const res = tick(id, { propertyId: 99 });
    assert.equal(res.statusCode, 404);
  });
}
