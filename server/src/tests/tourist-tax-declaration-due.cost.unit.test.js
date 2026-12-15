// specs/tourist-tax/tourist-tax-declaration-due-alert.md rule 11 + specs/tech/inte-performance.md rule 5 (loop Dec r2 finance-devis-14) — the home's reminder reads OUR rows still to declare:
// no platform stay is priced for it, a declared stay is neither listed nor replayed through the engine, and the platform label of a key is looked up once.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

// The counters wrap the exports before any model is loaded: the models destructure them at load time.
const stored = require('../domains/reservations/utils/storedReservationQuote');
const calls = { figure: 0, replay: 0 };
const { touristTaxFigureOfStoredReservation, quoteStoredReservation } = stored;
stored.touristTaxFigureOfStoredReservation = (...args) => { calls.figure += 1; return touristTaxFigureOfStoredReservation(...args); };
stored.quoteStoredReservation = (...args) => { calls.replay += 1; return quoteStoredReservation(...args); };

const {
  db, NO_ACOMPTE, PLATFORM, S, fiche, pay,
} = require('./moneyLedgerFixture');
const touristTaxReportModel = require('../domains/finance/models/touristTaxReportModel');

const pad2 = (n) => String(n).padStart(2, '0');
const previousMonth = () => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + 14, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
};
const nextMonthOf = (month) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
};

test('rule 11 — getDeclarationsDue prices no platform stay, replays no declared stay, and still lists what is left', (t) => {
  const month = previousMonth();
  const today = `${nextMonthOf(month)}-05`;
  const stay = (platform, day) => {
    const created = fiche(NO_ACOMPTE, platform, { startDate: `${month}-${day}`, endDate: `${month}-${pad2(Number(day) + 2)}` });
    pay(created.id, S);
    return created;
  };
  const left = stay('direct', '10');
  const declared = stay('direct', '14');
  stay(PLATFORM.remitted, '18');
  stay(PLATFORM.reversed, '22');
  db.prepare("UPDATE reservations SET touristTaxDeclaredAt = datetime('now') WHERE id = ?").run(declared.id);

  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${today}T12:00:00`).getTime() });
  calls.figure = 0;
  calls.replay = 0;
  const { lines } = touristTaxReportModel.getDeclarationsDue({ today });
  const line = lines.find((l) => l.month === month && l.propertyId === NO_ACOMPTE);
  assert.ok(line, 'the stay left to declare still raises its line');
  assert.equal(line.staysCount, 2, 'the declared stay is not counted: the line is what remains (the direct stay and the reversed platform stay, both ours)');
  assert.equal(calls.figure, 0, 'no platform stay is priced for the reminder');
  // The reversed platform's stay is OURS to remit (rule 1 reads every row of ours): one replay for it and one for the direct stay left, none for the declared one.
  assert.equal(calls.replay, 2, 'only the undeclared stays of ours are replayed through the engine');
  assert.ok(left.id);
});

test('rule 11 — the report page still lists the platform stays and the declared ones (the reminder\'s shortcut is the reminder\'s only)', (t) => {
  const month = previousMonth();
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${nextMonthOf(month)}-05T12:00:00`).getTime() });
  calls.figure = 0;
  const read = touristTaxReportModel.getReport({ period: 'month', month, today: `${nextMonthOf(month)}-05` });
  assert.equal(read.ok, true);
  const entry = read.data.byProperty.find((p) => p.propertyId === NO_ACOMPTE);
  assert.ok(entry.declaredRowsCount >= 1, 'the declared stay is on the page');
  assert.ok(entry.platformRemittedStaysCount >= 1, 'the platform-remitted stay is on the page');
  assert.ok(calls.figure >= 1, 'the page prices the platform stays as before');
});
