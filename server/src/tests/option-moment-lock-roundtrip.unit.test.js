// specs/options/option-day-evening-prices.md rule 9 — the lock through the real store: a card line priced by moment is written by the
// booking lines store, read back by the pricing snapshot loader, and re-priced from that snapshot after the grid changes or the switch
// is turned off. The occurrences' own prices must survive both.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const articles = require('../domains/pricing/utils/pricing/articles');
const bookingLinesModel = require('../domains/reservations/models/bookingLinesModel');
const { setMomentClock } = require('../domains/catalogue/ports/momentClockProvider');
const { STAY, optionRow } = require('./articlesFixtures');

const DDL = `
  CREATE TABLE reservations (id INTEGER PRIMARY KEY AUTOINCREMENT, tariffSnapshot TEXT);
  CREATE TABLE reservation_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL, unitPrice REAL,
    billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0,
    inComplement INTEGER DEFAULT 0, acompteContribTtc REAL, soldeContribTtc REAL,
    cardOccurrences TEXT, cardPersons REAL, sasArrivalOrigin INTEGER DEFAULT 0
  );
  CREATE TABLE reservation_custom_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, description TEXT, amount REAL, offered INTEGER DEFAULT 0, sortOrder INTEGER DEFAULT 0);
  CREATE TABLE reservation_resources (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, resourceId INTEGER, quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0, sessions TEXT);
  CREATE TABLE reservation_nights (reservationId INTEGER, date TEXT, seasonLabel TEXT, pricingMode TEXT, price REAL);
`;

const GRID = { weekDay: 12, weekEvening: 15, weekendDay: 14, weekendEvening: 18 };
const RAISED = { weekDay: 20, weekEvening: 25, weekendDay: 30, weekendEvening: 40 };
const SAT = '2027-07-03'; // date-literal-ok: a Saturday
const MON = '2027-07-05'; // date-literal-ok: a Monday
const OCCURRENCES = [{ date: SAT, time: '12:30' }, { date: SAT, time: '19:30' }, { date: MON, time: '12:30' }];

const row = (over = {}) => optionRow({ id: 6, priceType: 'per_stay', showsPlanningCard: 1, price: 12, momentPricing: 1, momentPrices: JSON.stringify(GRID), ...over });
const price = (option, locked) => articles.quote({
  requests: [{ article: articles.makeArticle(option), portions: () => ({ quantity: 0, clampedFrom: null }), quantity: OCCURRENCES.length, occurrences: OCCURRENCES, locked }],
  stayContext: STAY,
}).lines[0];

test.before(() => setMomentClock({
  momentOf: ({ date, time }) => ({
    band: time >= '18:00' ? 'evening' : 'day',
    period: [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? 'weekend' : 'week',
  }),
}));
test.after(() => setMomentClock(null));

function storedLock() {
  const db = new Database(':memory:');
  db.exec(DDL);
  db.prepare('INSERT INTO reservations DEFAULT VALUES').run();
  const store = bookingLinesModel.buildModel(db);
  const sold = price(row(), null);
  assert.equal(sold.offeredFigures.totalPrice, 44);
  store.replaceOptions(1, [{
    optionId: 6, quantity: OCCURRENCES.length, unitPrice: sold.figures.unitPrice, billedUnits: sold.figures.billedUnits,
    priceType: 'per_stay', totalPrice: sold.offeredFigures.totalPrice, offered: false, cardOccurrences: sold.figures.cardOccurrences,
  }]);
  const [locked] = store.getPricingSnapshot(1).lockedOptionLines;
  return locked;
}

test('rule 9 — the snapshot loader hands the stored occurrences back to the pricer', () => {
  const locked = storedLock();
  assert.ok(locked.cardOccurrences, 'the locked line carries its occurrences');
});

test('rule 9 — a raised grid does not re-price a stored line on the next save', () => {
  const line = price(row({ momentPrices: JSON.stringify(RAISED) }), storedLock());
  assert.deepEqual(line.figures.cardOccurrences.map((o) => o.unitPrice), [14, 18, 12]);
  assert.equal(line.offeredFigures.totalPrice, 44);
});

test('rule 9 — turning the switch off keeps a stored mixed line at its own prices', () => {
  const line = price(row({ momentPricing: 0, price: 12 }), storedLock());
  assert.equal(line.offeredFigures.totalPrice, 44);
});

test('rule 9 — the fiche echoing the stored unit price back as a lock does not flatten a mixed line', () => {
  const locked = storedLock();
  const line = articles.quote({
    requests: [{
      article: articles.makeArticle(row({ momentPrices: JSON.stringify(RAISED) })), portions: () => ({ quantity: 0, clampedFrom: null }),
      quantity: OCCURRENCES.length, occurrences: OCCURRENCES, locked, unitOverride: Number(locked.unitPrice),
    }],
    stayContext: STAY,
  }).lines[0];
  assert.equal(line.offeredFigures.totalPrice, 44);
  assert.deepEqual(line.figures.priceDetail.map((d) => [d.count, d.unitPrice]), [[1, 14], [1, 18], [1, 12]], 'the grouped detail is still given');
});
