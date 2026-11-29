// specs/reservations/domain-privatization.md rule 23 (loop r5, site-quote-2) — the « Emails à envoyer » list and the e-mail history name a
// privatization's property as the composer does (« Domaine entier »), like the devis and reservation lists.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, fiche } = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { buildController } = require('../../../controllers/emailsController');

  const ID = 'domain-privatization';

  test.before(() => {
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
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
}
