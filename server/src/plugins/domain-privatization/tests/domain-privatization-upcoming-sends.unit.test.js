// specs/reservations/domain-privatization.md rule 23 (loop r5, site-quote-2) — the « E-mails à envoyer » list and the e-mail history name a
// privatization's property as the composer does (« Domaine entier »), like the devis and reservation lists; so do the guest-sequence
// simulation (« Envois à venir ») and the manual-compose reservation picker.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, fiche } = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { buildController } = require('../../../domains/emails/controllers/emailsController');

  const ID = 'domain-privatization';

  const registerOn = (target) => { registry.discard(ID); plugin.register(createContext(ID, { db: target, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) })); };

  test.before(() => {
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    registerOn(db);
  });

  function privatization() {
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 6 });
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(stay.id);
    db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, ?, 1, 6, 0, 0)').run(stay.id, NO_ACOMPTE);
    return stay;
  }

  const row = (reservationId) => ({ templateId: 1, templateName: 'T', dayOffset: 0, reservationId, startDate: '2099-01-01', occurrenceKey: '', propertyName: 'Sans acompte' }); // date-literal-ok: ordering only

  function controller({ pendingRows, historyRows }) {
    return buildController({
      database: db,
      templatesModel: { list: () => [] },
      logModel: { listPending: () => pendingRows, history: () => ({ rows: historyRows, total: historyRows.length }) },
      settingsModel: {},
      manualQueueModel: null,
    });
  }

  const call = (fn, query = {}) => { const out = {}; fn({ query }, { status() { return this; }, json(b) { out.body = b; return this; } }); return out.body; };

  test('rule 23 — the upcoming-sends list shows « Domaine entier » for a privatization and the property name for any other stay', () => {
    const stay = privatization();
    const plain = fiche(NO_ACOMPTE, 'direct', {});
    const ctl = controller({ pendingRows: [row(stay.id), row(plain.id)], historyRows: [] });
    const rows = call(ctl.pending);
    assert.equal(rows.find((r) => r.reservationId === stay.id).propertyName, 'Domaine entier');
    assert.equal(rows.find((r) => r.reservationId === plain.id).propertyName, 'Sans acompte');
  });

  test('rule 23 — the e-mail history shows « Domaine entier » for a privatization', () => {
    const stay = privatization();
    const ctl = controller({ pendingRows: [], historyRows: [{ id: 1, templateId: 1, reservationId: stay.id, status: 'sent', propertyName: 'Sans acompte' }] });
    assert.equal(call(ctl.history).rows[0].propertyName, 'Domaine entier');
  });

  test('rule 23 — the guest-sequence simulation (« Envois à venir ») shows « Domaine entier » for a privatization', () => {
    const { simulate } = require('../../../domains/emails/utils/guestEmailSequenceRunner');
    const guestEmailSendsModel = require('../../../domains/emails/models/guestEmailSendsModel');
    const emailTemplatesModel = require('../../../domains/emails/models/emailTemplatesModel');
    const fx = require('../../../tests/guestEmailSequenceFixtures');
    const sdb = fx.freshDb();
    applyPluginSchema(sdb, ID);
    fx.seedProperty(sdb);
    fx.seedClient(sdb);
    const resId = fx.seedReservation(sdb, { createdAt: '2026-09-01 10:00:00', startDate: '2026-10-02', endDate: '2026-10-03' }); // date-literal-ok: fixed simulation window
    sdb.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(resId);
    sdb.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, 1, 1, 2, 0, 0)').run(resId);
    const plain = fx.seedReservation(sdb, { createdAt: '2026-09-01 10:00:00', startDate: '2026-10-05', endDate: '2026-10-06' }); // date-literal-ok: fixed simulation window
    // The plugin reads its own tables through the database it is registered on: register it on the simulation's database, then put it back.
    let result;
    registerOn(sdb);
    try {
      result = simulate(
        { database: sdb, ledger: guestEmailSendsModel.buildModel(sdb), settingsModel: fx.settingsStub(), templatesModel: emailTemplatesModel.buildModel(sdb) },
        { from: '2026-09-18', to: '2027-01-31', today: '2026-09-18' }, // date-literal-ok: fixed simulation window
      );
    } finally {
      registerOn(db);
    }
    const mine = result.rows.filter((r) => r.reservationId === resId);
    assert.ok(mine.length > 0);
    assert.ok(mine.every((r) => r.propertyName === 'Domaine entier'));
    assert.ok(result.rows.filter((r) => r.reservationId === plain).every((r) => r.propertyName === 'La Granja'));
  });

  test('rule 23 — the manual-compose reservation picker shows « Domaine entier » for a privatization', () => {
    const stay = privatization();
    const out = call(controller({ pendingRows: [], historyRows: [] }).eligibleReservations);
    assert.equal(out.find((r) => r.id === stay.id).propertyName, 'Domaine entier');
  });

  test('rule 23 — the « Quand ? » example of the template editor names a privatization « Domaine entier »', () => {
    const stay = privatization();
    // The earliest stay of the fixture database, so the example picks this one whatever ran before.
    db.prepare("UPDATE reservations SET startDate = '1990-01-01', endDate = '1990-01-03' WHERE id = ?").run(stay.id); // date-literal-ok: sorts before every other stay
    const next = require('../../../domains/emails/models/emailTemplatesModel').buildModel(db).nextStay('1989-12-31', 0); // date-literal-ok: just before the stay above
    assert.equal(next.propertyName, 'Domaine entier');
  });
}
