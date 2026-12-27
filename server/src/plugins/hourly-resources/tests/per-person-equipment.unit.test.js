// specs/resources/per-person-equipment.md — the equipment per person of an hourly resource (the bath's bathrobes): the units billed (rules 5-6), the engine's line, the site's merged
// view (rules 8-9), the visit that follows its people (rules 16, 24), the stay's managed option line (rules 18-20), the planning (rule 22) and the resource save (rule 1, edge cases).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const sdk = require('../../sdk');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');
const { createEquipment, billedUnits } = require('../equipment');
const { buildModel } = require('../planningCardsModel');
const sessionEquipment = require('../../../domains/reservations/utils/sessionEquipment');

const ROBE_PRICE = 8;
// The bathrobe is NOT sold outside a stay on its own: the equipment line is the resource's, whatever the article's own switch says (rule 4).
const robe = fx.newOption({ title: 'Peignoir', price: ROBE_PRICE, sellableExternally: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
const plain = fx.newResource({ name: 'Sauna', sessionMaxPeople: 8 });
fx.publishTerms();

const equipment = createEquipment({ db: fx.db });
const resourceRow = (id) => fx.db.prepare('SELECT * FROM resources WHERE id = ?').get(id);

const suggested = sdk.coreModule('suggestedArticles');
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
  terms: fx.ctx.terms,
  payments: {},
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: (resourceId) => suggested.resolve({ context: { kind: 'resource', id: resourceId }, customerContext: 'external' }),
  notify() {},
  sendTemplate: async () => {},
  address: () => '',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});
const START = `${fx.DAY}T10:00`;
const quoteFor = (resourceId, people) => service.quote({
  resourceId, start: START, minutes: 120, ...(people === undefined ? {} : { people }),
});

test('rule 5 — an outside party pays max(0, people − included): 1..8 people with 2 included owe 0,0,1…6 units', () => {
  const owed = [1, 2, 3, 4, 5, 6, 7, 8].map((people) => billedUnits({ customer: 'external', people, included: 2 }));
  assert.deepEqual(owed, [0, 0, 1, 2, 3, 4, 5, 6]);
});

test('rule 6 — a hosted guest pays the count typed on the session in full, the included units never apply', () => {
  assert.equal(billedUnits({ customer: 'hosted', count: 3, included: 2 }), 3);
  assert.equal(billedUnits({ customer: 'hosted', count: 0, included: 2 }), 0);
});

test('rule 2 — a resource with no equipment article prices exactly as before, whatever the party', () => {
  const base = quoteFor(plain, undefined);
  assert.equal(base.ok, true);
  assert.equal(quoteFor(plain, 7).data.dueCents, base.data.dueCents);
  assert.equal(equipment.of(resourceRow(plain)), null);
  assert.deepEqual(fx.offer.equipmentFor({ resourceId: plain, people: 6 }), { ok: true, units: 0, label: null, line: null });
  assert.equal(fx.offer.limits({ resourceId: plain }).equipment, null);
});

test('rules 3, 7 — the unit price is the article\'s, the engine bills it as a quantity on its own family: no NEEDS_STAY, the article\'s VAT class', () => {
  const owed = fx.offer.equipmentFor({ resourceId: bath, people: 5, fulfilmentRef: 'x' });
  assert.equal(owed.ok, true);
  assert.deepEqual([owed.units, owed.label, owed.line.quantity, owed.line.unitCents, owed.line.totalCents, owed.line.vatClass], [3, 'Personne supplémentaire', 3, ROBE_PRICE * 100, 3 * ROBE_PRICE * 100, 'catering']);
  assert.deepEqual(fx.offer.limits({ resourceId: bath }).equipment, { articleRef: `option:${robe}`, label: 'Peignoir', included: 2 });
});

test('rules 8, 27 — the site re-quotes with the people: the total moves by the equipment, which is its own « Personne supplémentaire » line (never « Peignoir », never « inclus »)', () => {
  const included = quoteFor(bath, 2).data;
  const four = quoteFor(bath, 4).data;
  assert.equal(four.dueCents - included.dueCents, 2 * ROBE_PRICE * 100);
  assert.equal(four.parts.reduce((sum, part) => sum + part.cents, 0) + four.extras.reduce((sum, e) => sum + e.cents, 0), four.dueCents);
  assert.doesNotMatch(JSON.stringify(four), /Peignoir|inclus|included/i);
  assert.deepEqual(four.extras.map((e) => [e.label, e.qty, e.cents, e.detail]), [['Personne supplémentaire', 2, 2 * ROBE_PRICE * 100, null]]);
});

test('rule 8, edge cases — an old connector sends no people: the price already includes them, no equipment; a party out of 1..max is refused', () => {
  assert.equal(quoteFor(bath, undefined).data.dueCents, quoteFor(bath, 2).data.dueCents);
  assert.deepEqual([quoteFor(bath, 0).code, quoteFor(bath, 9).code, quoteFor(bath, 'x').code], ['PEOPLE_INVALID', 'PEOPLE_INVALID', 'PEOPLE_INVALID']);
});

test('rule 10 — the « à partir de » price of the offer stays the price for the included people', () => {
  const [entry] = service.resources().filter((r) => r.id === bath);
  assert.equal(entry.fromCents, 5000);
});

test('rule 35 — the offer names the people the price covers and what each extra person pays; a resource with no equipment names neither', () => {
  const [entry] = service.resources().filter((r) => r.id === bath);
  assert.equal(entry.includedPeople, 2);
  assert.equal(entry.extraPersonCents, ROBE_PRICE * 100);
  assert.doesNotMatch(JSON.stringify(entry), /equipment|Peignoir/);
  const [sauna] = service.resources().filter((r) => r.id === plain);
  if (sauna) assert.ok(!('includedPeople' in sauna) && !('extraPersonCents' in sauna));
});

const property = fx.insert('properties', { name: 'Gîte' });
const client = fx.insert('clients', { firstName: 'Léa', lastName: 'Martin' });
const stayWith = (sessions) => {
  const stay = fx.insert('reservations', {
    kind: 'reservation', propertyId: property, clientId: client, startDate: fx.DAY, endDate: dayOf(2),
  });
  fx.insert('reservation_resources', {
    reservationId: stay, resourceId: bath, quantity: 1, sessions: JSON.stringify(sessions),
  });
  return stay;
};

// A booking made the way the site pays one: the equipment is a fulfilment of the sale, the team reads it as its own line.
let dayCounter = 0;
const dayOf = (offset) => new Date(Date.parse(`${fx.DAY}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
function bookFor(people, { locked = false, name = 'Léa Martin' } = {}) {
  // A Monday-to-Thursday day: the fixture sells the outside day band in the week only.
  do { dayCounter += 1; } while (![1, 2, 3, 4].includes(new Date(`${dayOf(dayCounter)}T12:00:00Z`).getUTCDay()));
  const day = dayOf(dayCounter);
  const quote = fx.offer.quote({
    resourceId: bath, date: day, start: '10:00', coveredBand: 'day', coveredMinutes: 120, coveredPeriod: null, extraMinutes: 0,
  });
  assert.equal(quote.ok, true, quote.message);
  const owed = fx.offer.equipmentFor({ resourceId: bath, people });
  const fulfilments = [{ role: 'session', ...quote.session.line }, ...(owed.line ? [{ role: 'equipment', ...owed.line }] : [])];
  const answer = fx.offer.bookOutside({
    resourceId: bath,
    date: day,
    start: '10:00',
    end: quote.endTime,
    customer: { name, email: 'lea@example.test', phone: '0612345678' },
    people,
    peopleLocked: locked,
    fulfilments,
    lines: [],
    tenders: [],
    channel: 'site',
    now: fx.NOW,
  });
  assert.equal(answer.ok, true, answer.message);
  return Number(answer.bookingId);
}

const equipmentLinesOf = (id) => fx.visits.view(fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id)).body.lines.filter((l) => l.label === 'Personne supplémentaire' && l.status !== 'cancelled');

test('rules 27, 32 — the team sees the distinct line « Personne supplémentaire × 2 » on the visit, with the article\'s own VAT; the booking\'s stored total stays the session\'s', () => {
  const id = bookFor(4);
  const lines = equipmentLinesOf(id);
  assert.deepEqual(lines.map((l) => [l.label, l.quantity, l.totalCents]), [['Personne supplémentaire', 2, 2 * ROBE_PRICE * 100]]);
  const row = fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
  assert.equal(row.totalPrice, fx.offer.quote({
    resourceId: bath, date: row.date, start: '10:00', coveredBand: 'day', coveredMinutes: 120, coveredPeriod: null, extraMinutes: 0,
  }).session.totalCents / 100);
  assert.equal(row.people, 4);
});

test('rule 24 — changing the people moves the visit\'s equipment: up adds units due, down retires the unpaid ones, journaled lines of the document', () => {
  const id = bookFor(4);
  const up = fx.bookings.setPeople(id, 6);
  assert.deepEqual([up.ok, up.people, up.error], [true, 6, undefined]);
  assert.deepEqual(equipmentLinesOf(id).map((l) => [l.quantity, l.totalCents]), [[4, 4 * ROBE_PRICE * 100]]);
  fx.bookings.setPeople(id, 2);
  assert.deepEqual(equipmentLinesOf(id), []);
});

test('rule 24 — once the equipment is paid the people never go below the paid party: « Déjà réglé pour 4 personnes. »; a raise adds only the difference', () => {
  const id = bookFor(4);
  const saleId = Number(fx.db.prepare('SELECT saleRef FROM resource_bookings WHERE id = ?').get(id).saleRef.split(':')[1]);
  const due = fx.visits.documentOf(fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id)).totals.remainingCents;
  fx.sales.addHistory(saleId, 'test', 'test');
  fx.standaloneSale.receive(saleId, { method: 'card', amountCents: due, paidAt: fx.DAY, source: 'test' });
  assert.equal(fx.visits.documentOf(fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id)).totals.remainingCents, 0);
  const refused = fx.bookings.setPeople(id, 3);
  assert.deepEqual([refused.status, refused.code, refused.error], [409, 'PEOPLE_PAID', 'Déjà réglé pour 4 personnes.']);
  assert.equal(fx.db.prepare('SELECT people FROM resource_bookings WHERE id = ?').get(id).people, 4);
  assert.equal(fx.bookings.setPeople(id, 5).ok, true);
  const quantities = equipmentLinesOf(id).filter((l) => l.status !== 'cancelled').map((l) => l.quantity).sort();
  assert.deepEqual(quantities, [1, 2]);
});

test('rule 16 — a voucher\'s people are locked: another number is refused on the visit (PEOPLE_LOCKED), the same one is accepted', () => {
  const id = bookFor(4, { locked: true });
  const refused = fx.bookings.setPeople(id, 5);
  assert.deepEqual([refused.status, refused.code, refused.error], [409, 'PEOPLE_LOCKED', 'Fixé par le bon : 4 personnes.']);
  assert.equal(fx.bookings.setPeople(id, 4).ok, true);
});

test('rule 5, 23 — a team booking from the planning declares its people (PEOPLE_REQUIRED without them) and its preview re-quotes the equipment', async () => {
  const { createController } = require('../controller');
  const controller = createController({
    bookings: () => fx.bookings, scheduling: () => ({}), planningCards: () => ({}), reservations: {}, invoicing: null, equipment: () => equipment,
  });
  const call = (handler, body) => new Promise((resolve) => {
    const res = { status(code) { this.code = code; return this; }, json(payload) { resolve({ code: this.code || 200, body: payload }); return this; } };
    controller[handler]({ body, params: {}, query: {}, user: { role: 'admin' } }, res);
  });
  const draft = {
    resourceId: bath, date: fx.DAY, startTime: '16:00', endTime: '17:00', clientId: fx.newClient(),
  };
  const missing = await call('create', draft);
  assert.deepEqual([missing.code, missing.body.code], [400, 'PEOPLE_REQUIRED']);
  const preview = await call('preview', { ...draft, people: 5 });
  assert.deepEqual([preview.body.equipment.label, preview.body.equipment.units, preview.body.equipment.cents], ['Personne supplémentaire', 3, 3 * ROBE_PRICE * 100]);
  const created = await call('create', { ...draft, people: 5 });
  assert.equal(created.code, 200);
  assert.equal(fx.db.prepare('SELECT people FROM resource_bookings WHERE id = ?').get(created.body.id).people, 5);
  // The first write of the visit (« Valider l'arrivée ») brings the equipment of the people already declared.
  const row = fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(created.body.id);
  const seen = fx.visits.view(row, { draft: {} }).body.lines.filter((l) => l.label === 'Personne supplémentaire');
  assert.deepEqual(seen.map((l) => l.quantity), [3]);
});

test('rule 22 — the planning card shows the equipment to hand out: the whole party of an outside session, the typed count of a hosted one, nothing without an article', () => {
  const id = bookFor(4, { name: 'Planning' });
  assert.deepEqual(fx.bookings.findById(id).equipment, { label: 'Peignoir', count: 4 });
  const stay = stayWith([{ date: fx.DAY, start: '14:00', end: '15:00', equipment: 3 }]);
  const cards = buildModel(fx.db).cardsInRange({ from: fx.DAY, to: fx.DAY })[fx.DAY].items.filter((item) => item.kind === 'session' && item.reservationId === stay);
  assert.deepEqual(cards.map((c) => c.equipment), [{ label: 'Peignoir', count: 3 }]);
  assert.equal(fx.bookings.findById(bookForPlain()).equipment, null);
});

function bookForPlain() {
  const created = fx.bookings.createBooking({
    resourceId: plain, date: fx.DAY, startTime: '18:00', endTime: '19:00', clientId: fx.newClient(), people: 3,
  });
  return created.id;
}

test('rule 20 — the stay\'s managed equipment is moved by the sessions\' counts, by delta; a quantity typed beside it is a standalone sale', () => {
  const body = {
    options: [{ optionId: robe, quantity: 9 }],
    resources: [{ resourceId: bath, sessions: [{ date: fx.DAY, start: '10:00', end: '11:00', equipment: 2 }, { date: fx.DAY, start: '12:00', end: '13:00', equipment: 1 }] }],
  };
  assert.equal(sessionEquipment.managedLines(fx.db, body, { reservationId: null }).changed, true);
  assert.deepEqual(body.options, [{ optionId: robe, quantity: 12 }], 'the sessions\' total added to the quantity typed');
  const fresh = { options: [], resources: body.resources };
  sessionEquipment.managedLines(fx.db, fresh, { reservationId: null });
  assert.deepEqual(fresh.options, [{ optionId: robe, quantity: 3 }]);
  const untouched = { options: [{ optionId: robe, quantity: 1 }] };
  assert.equal(sessionEquipment.managedLines(fx.db, untouched, { reservationId: null }).changed, false);
  const over = { resources: [{ resourceId: bath, sessions: [{ date: fx.DAY, start: '10:00', end: '11:00', equipment: 9 }] }] };
  assert.match(sessionEquipment.managedLines(fx.db, over, { reservationId: null }).error, /de 0 à 8/);
});

test('rule 20 — the stored total is what the line held for the sessions, and emptying every count removes the line', () => {
  const stay = stayWith([{ date: fx.DAY, start: '10:00', end: '11:00', equipment: 2 }]);
  assert.equal(sessionEquipment.storedTotal(fx.db, stay, robe), 2);
  const emptied = { options: [{ optionId: robe, quantity: 2 }], resources: [{ resourceId: bath, sessions: [{ date: fx.DAY, start: '10:00', end: '11:00' }] }] };
  sessionEquipment.managedLines(fx.db, emptied, { reservationId: stay });
  assert.deepEqual(emptied.options, [], 'every count back to 0 removes the managed line');
  const body = { options: [{ optionId: robe, quantity: 3 }], resources: [{ resourceId: bath, sessions: [{ date: fx.DAY, start: '10:00', end: '11:00', equipment: 1 }] }] };
  sessionEquipment.managedLines(fx.db, body, { reservationId: stay });
  assert.deepEqual(body.options, [{ optionId: robe, quantity: 2 }], 'the one unit typed beside the sessions\' two stays, plus the new count');
});

test('rule 1, edge cases — the save refuses an included count above the maximum, an article whose price reads the stay, an archived one, an unknown one; accepts a fixed-price option', () => {
  const perPerson = fx.newOption({ title: 'Linge', priceType: 'per_person' });
  const archived = fx.newOption({ title: 'Ancien peignoir', archivedAt: '2026-01-01' }); // date-literal-ok: a stored archive mark
  const valid = (payload, stored = null) => equipment.validate({
    priceType: 'per_hour', showsPlanningCard: 1, sessionMaxPeople: 8, ...payload,
  }, stored);
  assert.deepEqual(valid({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2 }), []);
  assert.deepEqual(valid({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 9 }).map((d) => d.field), ['equipmentIncludedExternal']);
  assert.deepEqual(valid({ equipmentArticleRef: `option:${perPerson}` }).map((d) => d.field), ['equipmentArticleRef']);
  assert.deepEqual(valid({ equipmentArticleRef: `option:${archived}` }).map((d) => d.field), ['equipmentArticleRef']);
  assert.deepEqual(valid({ equipmentArticleRef: 'option:999999' }).map((d) => d.field), ['equipmentArticleRef']);
  assert.deepEqual(valid({ equipmentArticleRef: `option:${archived}` }, { equipmentArticleRef: `option:${archived}` }), [], 'an article archived since is kept until another is picked (quotes keep the stored price)');
  assert.deepEqual(valid({ equipmentArticleRef: null }), []);
});

test('rule 1, edge cases — an article whose price reads the stay is refused whatever the planning card, and only an option of the catalogue may serve as equipment', () => {
  const perPerson = fx.newOption({ title: 'Linge de bain', priceType: 'per_person' });
  const valid = (payload) => equipment.validate({ priceType: 'per_hour', sessionMaxPeople: 8, ...payload });
  assert.deepEqual(valid({ showsPlanningCard: 0, equipmentArticleRef: `option:${perPerson}` }).map((d) => d.field), ['equipmentArticleRef']);
  assert.deepEqual(valid({ showsPlanningCard: 0, equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 9 }).map((d) => d.field), ['equipmentIncludedExternal']);
  assert.deepEqual(valid({ showsPlanningCard: 1, equipmentArticleRef: `resource:${plain}` }).map((d) => d.field), ['equipmentArticleRef']);
});

test('rule 24 — a visit booked before the article was configured is never billed retroactively: its sale document exists, later changes of its people go through the sync', () => {
  fx.db.prepare('UPDATE resources SET equipmentArticleRef = NULL WHERE id = ?').run(bath);
  const id = bookFor(4);
  assert.deepEqual(equipmentLinesOf(id), []);
  fx.db.prepare('UPDATE resources SET equipmentArticleRef = ? WHERE id = ?').run(`option:${robe}`, bath);
  const row = fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
  assert.deepEqual(equipmentLinesOf(id), [], 'reading the visit adds nothing');
  assert.equal(fx.visits.view(row).body.lines.some((l) => l.label === 'Personne supplémentaire'), false);
  assert.equal(fx.bookings.setPeople(id, 6).ok, true);
  assert.deepEqual(equipmentLinesOf(id).map((l) => l.quantity), [4], 'a change of the people bills the equipment the party now owes');
});
