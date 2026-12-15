// specs/reservations/domain-privatization.md rule 19bis (amended 2026-12-10, privatization-e1) and specs/tourist-tax/tourist-tax-declared-checkbox.md rule 11
// (D-L2-8) on a COMPOSED stay: a property row ticked « Déclaré » keeps what it declared (people and share of the tax at the tick); when the part's tax rose and
// the difference was collected since the tick, it is a « Complément de taxe de séjour » row of its own per property, tickable and reminded; a fall shows
// no negative row; the save is never refused (parity with the single fiche, D-L2-1).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const { mock } = test;
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, WITH_ACOMPTE, S, C, fiche, pay, put,
} = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const finance = require('../../../domains/finance/models/financeModel');
  const report = require('../../../domains/finance/models/touristTaxReportModel');

  const ID = 'domain-privatization';
  applyPluginSchema(db, ID);
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));

  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const atDay = (id, offset, fn) => {
    mock.timers.enable({ apis: ['Date'], now: new Date(`${rowOf(id).endDate}T12:00:00`).getTime() + offset * 86400000 });
    try { return fn(); } finally { mock.timers.reset(); }
  };
  const monthOf = (id) => new Date(new Date(`${rowOf(id).endDate}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 7);
  const rows = (id) => atDay(id, 40, () => report.getReport({ period: 'month', month: monthOf(id) }).data.stays
    .filter((r) => r.reservationId === id)
    .map((r) => ({
      property: r.propertyName, propertyId: r.splitPropertyId, added: Boolean(r.addedGuestsRow), tax: r.taxAmount, persons: r.taxedPersons, declared: r.declared,
    })));
  const due = (id) => atDay(id, 40, () => report.getDeclarationsDue({ today: new Date(Date.now()).toISOString().slice(0, 10) }).lines
    .map((l) => `${l.propertyName}:${l.amount}/${l.staysCount}`));
  const tick = (id, extra) => atDay(id, 3, () => finance.setTouristTaxDeclared({ reservationId: id, declared: true, ...extra }));
  const sum = (list) => r2(list.reduce((t, r) => t + r.tax, 0));
  const comp = (a, b) => ({
    plugin: ID, mode: 'multi', properties: [{ propertyId: NO_ACOMPTE, occupied: true, adults: a }, { propertyId: WITH_ACOMPTE, occupied: true, adults: b }], extraBeds: [],
  });
  const main = (list, name) => list.find((r) => r.property === name && !r.added);
  const own = (list, name) => list.find((r) => r.property === name && r.added);

  async function declaredStay(first, then, { rate = null, collect = true } = {}) {
    db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 1.2 WHERE id IN (?, ?)').run(NO_ACOMPTE, WITH_ACOMPTE);
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: first[0] + first[1], stayComposition: comp(...first) });
    pay(stay.id, S);
    assert.equal(tick(stay.id, { propertyId: NO_ACOMPTE }).ok, true);
    assert.equal(tick(stay.id, { propertyId: WITH_ACOMPTE }).ok, true);
    if (rate) db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = ? WHERE id IN (?, ?)').run(rate, NO_ACOMPTE, WITH_ACOMPTE);
    const saved = await put(stay, { adults: then[0] + then[1], stayComposition: comp(...then) });
    assert.equal(saved.statusCode, 200, 'the change is never refused');
    const open = rowOf(stay.id);
    if (collect && Number(open.complementAmount) > 0 && !open.complementPaid) pay(stay.id, C);
    return stay;
  }

  test('rule 19bis — +1 adult after both ticks: the declared rows keep their figures, the 2,40 collected since is its own row per property, reminded, tickable', async () => {
    const stay = await declaredStay([2, 2], [3, 2]);
    assert.equal(rowOf(stay.id).touristTaxTotal, 12);
    const list = rows(stay.id);
    assert.deepEqual([main(list, 'Sans acompte').tax, main(list, 'Sans acompte').persons, main(list, 'Sans acompte').declared], [4.8, 2, true], 'never the new amount as declared');
    assert.deepEqual([main(list, 'Avec acompte').tax, main(list, 'Avec acompte').declared], [4.8, true]);
    const extra = own(list, 'Sans acompte');
    assert.deepEqual([extra.tax, extra.declared], [2.4, false]);
    assert.equal(list.filter((r) => r.added).length, 1, 'one own row, for the property whose tax rose');
    assert.equal(sum(list), 12, 'Σ rows == the tax of the stay');
    assert.deepEqual(due(stay.id), ['Sans acompte:2.4/1']);
    assert.equal(atDay(stay.id, 40, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, addedGuests: true, propertyId: NO_ACOMPTE })).ok, true);
    assert.deepEqual(due(stay.id), [], 'ticked: nothing left to remind');
    assert.equal(own(rows(stay.id), 'Sans acompte').declared, true);
  });

  test('rule 19bis — a rise not collected yet is neither listed nor ticked (409), and the declared row still keeps its figure', async () => {
    const stay = await declaredStay([2, 2], [3, 2], { collect: false });
    const list = rows(stay.id);
    assert.equal(list.filter((r) => r.added).length, 0);
    assert.equal(main(list, 'Sans acompte').tax, 4.8);
    assert.deepEqual(due(stay.id), []);
    const refused = atDay(stay.id, 40, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, addedGuests: true, propertyId: NO_ACOMPTE }));
    assert.deepEqual([refused.ok, refused.status], [false, 409]);
    const unknown = atDay(stay.id, 40, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, addedGuests: true, propertyId: 987654 }));
    assert.deepEqual([unknown.ok, unknown.status, unknown.error], [false, 404, 'Ligne de déclaration introuvable.'], 'a property outside the split is no declaration row');
  });

  test('rule 19bis — a tax that FELL: the declared row stays what it declared, no negative row, nothing to remind', async () => {
    const stay = await declaredStay([3, 2], [2, 2]);
    assert.equal(rowOf(stay.id).touristTaxTotal, 9.6);
    const list = rows(stay.id);
    assert.deepEqual([main(list, 'Sans acompte').tax, main(list, 'Sans acompte').persons], [7.2, 3]);
    assert.equal(main(list, 'Avec acompte').tax, 4.8);
    assert.equal(list.filter((r) => r.added).length, 0);
    assert.deepEqual(due(stay.id), []);
  });

  test('rule 19bis — a rate change (1,20 → 2,00) with a party correction: 4,80 declared per property, the difference one own row each, Σ rows == the stay tax', async () => {
    const stay = await declaredStay([2, 2], [3, 2], { rate: 2 });
    assert.equal(rowOf(stay.id).touristTaxTotal, 20);
    const list = rows(stay.id);
    assert.equal(main(list, 'Sans acompte').tax, 4.8);
    assert.equal(main(list, 'Avec acompte').tax, 4.8);
    assert.equal(own(list, 'Sans acompte').tax, 7.2);
    assert.equal(own(list, 'Avec acompte').tax, 3.2);
    assert.equal(sum(list), 20);
  });

  test('rule 19bis — a part never changed after its tick reads as before; an untick drops what the tick kept', async () => {
    const stay = await declaredStay([2, 2], [2, 2]);
    const list = rows(stay.id);
    assert.equal(list.length, 2);
    assert.equal(sum(list), 9.6);
    assert.equal(atDay(stay.id, 3, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: false, propertyId: NO_ACOMPTE })).ok, true);
    assert.equal(db.prepare('SELECT touristTaxDeclaredRow AS kept FROM privatization_properties WHERE reservationId = ? AND propertyId = ?').get(stay.id, NO_ACOMPTE).kept, null);
  });

  test('rule 19bis — the kept figures survive a later save of the fiche', async () => {
    const stay = await declaredStay([2, 2], [3, 2]);
    await put(stay, { notes: 'rien de changé' });
    assert.equal(main(rows(stay.id), 'Sans acompte').tax, 4.8);
    assert.equal(own(rows(stay.id), 'Sans acompte').tax, 2.4);
  });
}
