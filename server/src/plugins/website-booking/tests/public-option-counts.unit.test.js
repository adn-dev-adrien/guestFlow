require('./isolatedDb');
// specs/linen/bathrobe-stay-option.md rules 6-7, 20 — the website adjusts the count of the bath linen (people served): optional `persons` on an option line,
// `optionCounts` on the quote. Additive: a connector that sends none gets today's result. The bathrobe is never offered in the lodging tunnel (rule 20).
const test = require('node:test');
const assert = require('node:assert/strict');

require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2027-01-01'; // date-literal-ok: nothing compares it with today
const db = require('../../../database');
require('../settings').termsSettings = () => ({ requireTermsAcceptance: false });
const bookingCtl = require('../controllers/publicBookingRequestController');
const quoteCtl = require('../controllers/publicQuoteController');
const { validateStayInput } = require('../publicInputValidation');
const catalogCtl = require('../controllers/publicCatalogController');

const pid = Number(db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 6)").run().lastInsertRowid);
db.prepare('INSERT INTO pricing_rules (propertyId, label, pricePerNight, dateRanges, minNights) VALUES (?, \'An\', 100, ?, 1)')
  .run(pid, JSON.stringify([{ startDate: '2027-01-01', endDate: '2027-12-31' }])); // date-literal-ok: nothing compares it with today
const LINEN = Number(db.prepare("SELECT id FROM options WHERE autoOptionType = 'bathroom_linen'").get().id);
db.prepare("UPDATE options SET price = 8, priceType = 'per_person' WHERE id = ?").run(LINEN);
db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(pid, LINEN);
const ROBE = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBathrobe, autoOptionType) VALUES ('Peignoir', 'per_stay', 5, 1, 'bathrobe')").run().lastInsertRowid);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(pid, ROBE);

const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const stay = { propertyId: pid, startDate: '2027-07-03', endDate: '2027-07-05', adults: 2, teens: 1, children: 2 }; // date-literal-ok: nothing compares it with today
const quote = async (options) => { const r = res(); await quoteCtl.quote({ body: { ...stay, options }, headers: {}, query: {} }, r); assert.equal(r.statusCode, 200); return r.body.data; };
const line = (data, optionId) => data.options.find((o) => o.optionId === optionId);

test('validation: `persons` is a whole number from 1; absent it is not on the line', () => {
  const ok = validateStayInput({ ...stay, options: [{ optionId: LINEN, quantity: 1, persons: 3 }, { optionId: ROBE, quantity: 1 }] }, { todayIso: '2027-01-01' }); // date-literal-ok: nothing compares it with today
  assert.deepEqual(ok.value.options, [{ optionId: LINEN, quantity: 1, persons: 3 }, { optionId: ROBE, quantity: 1 }]);
  for (const bad of [0, -1, 1.5, 'x', 1000]) {
    const refused = validateStayInput({ ...stay, options: [{ optionId: LINEN, quantity: 1, persons: bad }] }, { todayIso: '2027-01-01' }); // date-literal-ok: nothing compares it with today
    assert.equal(refused.ok, false, `persons ${bad}`);
    assert.equal(refused.errors[0].field, 'options[0].persons');
  }
});

test('bath linen: no count = the whole party (today\'s result); a count = the people served', async () => {
  assert.equal(line(await quote([{ optionId: LINEN, quantity: 1 }]), LINEN).total, 8 * 5);
  assert.equal(line(await quote([{ optionId: LINEN, quantity: 1, persons: 3 }]), LINEN).total, 8 * 3);
});

test('the bathrobe linked to the property is neither listed nor accepted by the lodging tunnel', async () => {
  const r = res();
  await catalogCtl.listOptions({ params: { id: String(pid) }, headers: {}, query: {} }, r);
  const listed = [...r.body.data.ungrouped, ...r.body.data.groups.flatMap((g) => g.options)].map((o) => o.id);
  assert.ok(listed.includes(LINEN));
  assert.ok(!listed.includes(ROBE));
  const refused = res();
  await quoteCtl.quote({ body: { ...stay, options: [{ optionId: ROBE, quantity: 1 }] }, headers: {}, query: {} }, refused);
  assert.equal(refused.statusCode, 422);
});

test('the quote announces the counts the visitor may adjust', async () => {
  const data = await quote([{ optionId: LINEN, quantity: 1, persons: 4 }]);
  assert.deepEqual(data.optionCounts, [{ optionId: LINEN, kind: 'persons', selected: 4, default: 5, min: 1, max: 6 }]);
});

test('the booking request stores the counts on the devis', () => {
  const guest = { firstName: 'Ana', lastName: 'Bel', email: 'ana@example.fr', phone: '+33612345678' };
  const r = res();
  bookingCtl.create({ body: { ...stay, guest, options: [{ optionId: LINEN, quantity: 1, persons: 3 }] }, headers: {}, query: {} }, r);
  assert.ok(r.statusCode < 300, JSON.stringify(r.body));
  const id = db.prepare('SELECT id FROM reservations ORDER BY id DESC LIMIT 1').get().id;
  const rows = Object.fromEntries(db.prepare('SELECT optionId, quantity, cardPersons, countFollowsParty FROM reservation_options WHERE reservationId = ?').all(id).map((x) => [x.optionId, x]));
  assert.equal(rows[LINEN].cardPersons, 3);
});
