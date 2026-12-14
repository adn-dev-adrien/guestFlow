// specs/reservations/domain-privatization.md rules 21, 22, 23 — the devis PDF prints the per-property table under « Privatisation du domaine »
// and « Domaine entier » as its property; the e-mails name the stay « le domaine »; the planning draws one card per occupied property (its
// placed people and extra beds) and one « Bloqué — privatisation <client> » row per closed-only property, and its cleaning alerts read
// every occupied property; the devis and reservation lists show « Domaine entier ».
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');
const {
  db, respond, NO_ACOMPTE, WITH_ACOMPTE, fiche,
} = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { generateDevisPdf, __test } = require('../../../domains/devis/utils/devisPdf');
  const { labels } = require('../../../domains/devis/utils/devisPdfLabels');
  const { buildContext } = require('../../../domains/emails/utils/emailContextBuilder');
  const { buildController } = require('../../../domains/calendar/controllers/planningController');
  const planningAlertsModel = require('../../../domains/calendar/models/planningAlertsModel');
  const planningDaysModel = require('../../../domains/calendar/models/planningDaysModel');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const ID = 'domain-privatization';
  const THIRD = 7;

  test.before(() => {
    db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests) VALUES (?, 'Casa', 4)").run(THIRD);
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
  });

  function privatization(parts, { beds = [] } = {}) {
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 6 });
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(stay.id);
    const insert = db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, ?, ?, ?, ?, ?)');
    parts.forEach((p) => insert.run(stay.id, p.propertyId, p.occupied === false ? 0 : 1, p.adults || 0, p.children || 0, p.babies || 0));
    beds.forEach((b) => db.prepare('INSERT INTO privatization_extra_beds (reservationId, propertyId, label, beds, adults, children) VALUES (?, ?, ?, 1, ?, ?)')
      .run(stay.id, b.propertyId, 'Lit', b.adults || 0, b.children || 0));
    return stay;
  }

  const COMPOSITION = {
    plugin: ID,
    lines: [
      { kind: 'property', propertyId: 1, label: 'Estiva', nights: 2, amount: 400, status: 'Occupé' },
      { kind: 'property', propertyId: 2, label: 'Granja', nights: 2, amount: 300, detail: 'Bloqué seulement' },
      { kind: 'extraBed', propertyName: 'Estiva', label: 'Lit d’appoint', nights: 2, amount: 40 },
    ],
    subtotal: 740,
    display: { propertyLabel: 'Domaine entier', stayName: 'le domaine', documentTitle: 'Privatisation du domaine' },
  };

  async function pdfText(composition, over = {}) {
    const calls = [];
    const realText = PDFDocument.prototype.text;
    PDFDocument.prototype.text = function patched(text, ...rest) {
      calls.push(String(text));
      return realText.call(this, text, ...rest);
    };
    const events = [];
    try {
      const full = {
        id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: '2027-07-01', endDate: '2027-07-03', adults: 8, children: 0, babies: 0, // date-literal-ok — pure PDF builder
        totalPrice: 740, finalPrice: 740, touristTaxTotal: 22, client: { firstName: 'Jo', lastName: 'Ng' }, options: [], resources: [], nights: [],
        property: { id: 1, name: 'Estiva' }, __trace: (e) => events.push(e), ...over,
      };
      await generateDevisPdf(full, {}, { composition, finalPrice: 740, touristTaxTotal: 22 });
    } finally {
      PDFDocument.prototype.text = realText;
    }
    return { text: calls.join('\n'), summary: events[0] };
  }

  test('rule 21 — the PDF prints one row per composition line under the composer\'s title, with « Domaine entier » as its property', async () => {
    const { text, summary } = await pdfText(COMPOSITION);
    assert.equal(summary.tableTitle, 'Privatisation du domaine');
    assert.equal(summary.propertyLabel, 'Domaine entier');
    assert.deepEqual(summary.rows.map((r) => [r.desc, r.qty, r.amount]), [
      ['Estiva — Occupé', 2, 400], ['Granja — Bloqué seulement', 2, 300], ['Lit d’appoint (Estiva) ', 2, 40],
    ].map(([d, q, a]) => [d.trim(), q, a]));
    assert.match(text, /Privatisation du domaine/);
    assert.match(text, /Domaine entier/);
  });

  test('rule 21 — TOTAL = the printed rows + the tax: the PDF adds nothing the table does not show', async () => {
    const { summary } = await pdfText(COMPOSITION);
    assert.equal(summary.total, 762, '740 € of rows + 22 € of tax');
  });

  test('rule 21 — a negotiated price prints one row at that amount, the per-property detail kept in its designation', async () => {
    const { summary } = await pdfText({ ...COMPOSITION, customPrice: 700 }, { customPrice: 700, finalPrice: 700 });
    assert.equal(summary.rows.length, 1);
    assert.equal(summary.rows[0].amount, 700);
    assert.match(summary.rows[0].desc, /Estiva — Occupé/);
    assert.match(summary.rows[0].desc, /Granja — Bloqué seulement/);
  });

  test('rule 21 — a quote without composition prints exactly what it printed before', async () => {
    const { summary } = await pdfText(undefined, { nights: [], customPrice: null });
    assert.equal(summary.tableTitle, labels('fr').pricingHeading);
    assert.equal(summary.propertyLabel, 'Estiva');
    assert.deepEqual(__test.compositionRows({ lines: [{ label: 'A', amount: 1 }] }).map((r) => r.desc), ['A']);
  });

  test('rule 21 — the e-mails name the stay « au domaine » (the plugin article); any other stay keeps its property', () => {
    const stay = privatization([{ propertyId: NO_ACOMPTE, adults: 6 }]);
    const mail = (id) => buildContext({
      // date-literal-ok: only the stay name is read from this context, nothing compares the dates with today
      reservation: { id, startDate: '2027-05-01', endDate: '2027-05-03', adults: 6, propertyId: NO_ACOMPTE },
      client: { firstName: 'A' }, property: { id: NO_ACOMPTE, name: 'Sans acompte' }, options: [], settings: {}, stayFacts: {},
    }).vars;
    assert.equal(mail(stay.id).propertyName, 'le domaine');
    assert.equal(mail(stay.id).propertyWithArticle, 'au domaine');
    const plain = fiche(WITH_ACOMPTE, 'direct', {});
    assert.equal(mail(plain.id).propertyName, 'Sans acompte');
  });

  function planningFor(day, side) {
    const controller = buildController({
      planningAlertsModel: { alertsInRange: () => ({ arrivals: {}, departures: {} }) },
      breakfastModel: { breakfastByDate: () => ({}) },
      planningOptionCardsModel: { cardsInRange: () => ({}) },
      planningDaysModel,
      detailOf: (id) => db.prepare('SELECT r.*, c.firstName, c.lastName FROM reservations r JOIN clients c ON c.id = r.clientId WHERE r.id = ?').get(id),
      today: () => day,
    });
    const out = {};
    controller.days({ user: { roles: ['admin'] }, query: { from: day, to: day } }, { status() { return this; }, json(b) { out.body = b; return this; } });
    return out.body.days[0][side];
  }

  test('rules 22, 28 — one arrival card per occupied property (the largest first) with its placed people and extra beds, one « Bloqué » row per closed-only property', () => {
    const stay = privatization(
      [{ propertyId: NO_ACOMPTE, adults: 4, children: 1 }, { propertyId: WITH_ACOMPTE, adults: 2, babies: 1 }, { propertyId: THIRD, occupied: false }],
      { beds: [{ propertyId: NO_ACOMPTE, adults: 1 }] },
    );
    const start = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(stay.id).startDate;
    const cards = planningFor(start, 'arrivals').filter((c) => c.id === stay.id);
    assert.deepEqual(cards.map((c) => c.cardKey), [`${stay.id}-${WITH_ACOMPTE}`, `${stay.id}-${NO_ACOMPTE}`]);
    assert.deepEqual(cards.map((c) => [c.propertyName, c.adults, c.children, c.babies]), [['Avec acompte', 2, 0, 1], ['Sans acompte', 5, 1, 0]]);
    const blocked = planningFor(start, 'blocked') || [];
    const mine = blocked.filter((b) => b.reservationId === stay.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].propertyName, 'Casa');
    assert.match(mine[0].label, /^Bloqué — privatisation /);
  });

  test('rule 22 — one departure card per occupied property, none for a closed-only one', () => {
    const stay = privatization([{ propertyId: NO_ACOMPTE, adults: 3 }, { propertyId: WITH_ACOMPTE, adults: 3 }, { propertyId: THIRD, occupied: false }]);
    const end = db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(stay.id).endDate;
    const cards = planningFor(end, 'departures').filter((c) => c.id === stay.id);
    assert.deepEqual(cards.map((c) => c.cardKey), [`${stay.id}-${WITH_ACOMPTE}`, `${stay.id}-${NO_ACOMPTE}`]);
  });

  test('rule 22 — an ordinary stay is one card with no cardKey, and a day with no privatization has no « blocked » key', () => {
    const plain = fiche(WITH_ACOMPTE, 'direct', {});
    const start = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(plain.id).startDate;
    const cards = planningFor(start, 'arrivals').filter((c) => c.id === plain.id);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].cardKey, undefined);
    assert.equal(planningFor(start, 'blocked'), undefined);
  });

  test('rule 22 — the cleaning alerts read every occupied property: an arrival on the 2nd property right after the event is flagged', () => {
    const event = privatization([{ propertyId: NO_ACOMPTE, adults: 3 }, { propertyId: WITH_ACOMPTE, adults: 3 }]);
    const { endDate } = db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(event.id);
    db.prepare("UPDATE reservations SET checkOutTime = '10:00' WHERE id = ?").run(event.id);
    const next = fiche(WITH_ACOMPTE, 'direct', {});
    db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day'), checkInTime = '11:00' WHERE id = ?").run(endDate, endDate, next.id);
    const alerts = planningAlertsModel.alertsInRange({ from: endDate, to: endDate });
    assert.equal(alerts.arrivals[next.id].type, 'red');
    assert.equal(alerts.departures[event.id].type, 'red');
  });

  test('rule 23 — the devis list and the reservation list show « Domaine entier »; other rows keep their property', () => {
    const stay = privatization([{ propertyId: NO_ACOMPTE, adults: 3 }]);
    const plain = fiche(WITH_ACOMPTE, 'direct', {});
    const res = respond();
    reservationsController.list({ query: {}, user: { roles: ['admin'] } }, res);
    assert.equal(res.body.find((r) => r.id === stay.id).propertyName, 'Domaine entier');
    assert.equal(res.body.find((r) => r.id === plain.id).propertyName, 'Avec acompte');

    db.prepare("UPDATE reservations SET kind = 'devis', devisStatus = 'draft' WHERE id IN (?, ?)").run(stay.id, plain.id);
    const listed = devisModel.list({});
    assert.equal(listed.find((d) => d.id === stay.id).propertyName, 'Domaine entier');
    assert.equal(listed.find((d) => d.id === plain.id).propertyName, 'Avec acompte');
  });
}
