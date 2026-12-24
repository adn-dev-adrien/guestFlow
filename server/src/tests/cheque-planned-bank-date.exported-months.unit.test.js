// specs/payments/cheque-planned-bank-date.md rule 23 and edge cases — a downloaded month does not move, whatever happens to Qonto or to the bank
// afterwards, and every cheque is booked once or listed as awaited.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, connect, chequeStay, creditCheque,
} = require('./chequePlannedBankDateFixture');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { journalEntries } = require('../domains/finance/utils/accounting/accountingOutput');
const { skipWithout, optionalPlugin } = require('../plugins/sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { create: createAccountingController } = optionalPlugin(() => require('../plugins/accounting-export/controller'));
const { storeLastCsvExport } = optionalPlugin(() => require('../plugins/accounting-export/settings'));

const RECEIVED = '2026-11-05'; // date-literal-ok — fixture day; a planned day already past stays past
const PLANNED = '2026-11-10'; // date-literal-ok — fixture day, past for good
const MONTHS = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03'];

const entriesOf = (stay, key) => journalEntries({ month: Number(key.slice(5)), year: Number(key.slice(0, 4)) }, createAccountingModel(db))
  .filter((e) => Number(e.reservationId) === stay.id).map((e) => [e.paidDate, Math.round(e.encaissementTtc * 100)]);
const booked = (stay) => MONTHS.flatMap((key) => entriesOf(stay, key));
const awaited = (stay) => pendingCheques.pending(db).some((c) => c.reservationId === stay.id);

// The accountant's download, as the page does it: the CSV route and what it stamps.
function download(key, at) {
  const controller = createAccountingController(createAccountingModel(db), {
    onCsvExported: (month, req, entries) => storeLastCsvExport(db, month, new Date(at), entries),
  });
  const res = { setHeader() {}, send() {}, status(code) { this.code = code; return this; }, json(body) { assert.fail(JSON.stringify(body)); } };
  controller.salesCsv({ query: { month: String(Number(key.slice(5))), year: key.slice(0, 4) } }, res);
}
const forgetExports = () => db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export'").run();
const fresh = (connected) => {
  forgetExports();
  db.prepare('DELETE FROM reservations').run();
  db.prepare('DELETE FROM bank_reconciliation_lines').run();
  connect(connected);
  return chequeStay({ paidDate: RECEIVED, planned: PLANNED });
};
const opts = { skip: skipWithout(['accounting-export']) };

test('a cheque exported on its planned day keeps it after Qonto is connected and the bank credits it', opts, () => {
  const stay = fresh(false);
  download('2026-11', '2026-12-02T09:00:00'); // date-literal-ok — the fixture's download
  assert.deepEqual(entriesOf(stay, '2026-11'), [[PLANNED, 50000]]);
  connect(true);
  assert.deepEqual(entriesOf(stay, '2026-11'), [[PLANNED, 50000]]);
  assert.equal(awaited(stay), false);
  creditCheque(stay, 50000, '2026-12-05T08:00:00.000Z'); // date-literal-ok — the fixture's credit
  assert.deepEqual(booked(stay), [[PLANNED, 50000]]);
});

test('a cheque left out of a downloaded month does not enter it when Qonto is disconnected: it goes to the next month', opts, () => {
  const stay = fresh(true);
  download('2026-11', '2026-12-02T09:00:00'); // date-literal-ok — the fixture's download
  connect(false);
  assert.deepEqual(entriesOf(stay, '2026-11'), []);
  assert.deepEqual(booked(stay), [['2026-12-01', 50000]]); // date-literal-ok — the first day of the first month not downloaded
  assert.equal(awaited(stay), false);
});

test('a credit matched after the month of its day was downloaded is booked in the next month', opts, () => {
  const stay = fresh(true);
  download('2026-11', '2026-12-02T09:00:00'); // date-literal-ok — the fixture's download
  creditCheque(stay, 50000, '2026-11-20T08:00:00.000Z'); // date-literal-ok — the fixture's credit, matched late
  assert.deepEqual(entriesOf(stay, '2026-11'), []);
  assert.deepEqual(booked(stay), [['2026-12-01', 50000]]); // date-literal-ok — the first day of the first month not downloaded
});

test('a month downloaded before it is over still takes the credits dated after the download', opts, () => {
  const stay = fresh(true);
  download('2026-11', '2026-11-12T09:00:00'); // date-literal-ok — a mid-month download
  creditCheque(stay, 50000, '2026-11-20T08:00:00.000Z'); // date-literal-ok — the fixture's credit, after that download
  assert.deepEqual(booked(stay), [['2026-11-20', 50000]]); // date-literal-ok — the credit day
});

// Every order of the four events that follow a reception, from both starting states.
function orders(items) {
  return items.length ? items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])) : [[]];
}

test('whatever the order of connect/disconnect, credit and downloads: booked at most once, or awaited; a downloaded month never moves', opts, () => {
  const EVENTS = ['toggle', 'toggle', 'credit', 'exportNovember', 'exportDecember'];
  const AT = ['2027-01-02T09:00:00', '2027-01-03T09:00:00', '2027-01-04T09:00:00', '2027-01-05T09:00:00', '2027-01-06T09:00:00']; // date-literal-ok — download instants, both months over
  const seen = new Set();
  for (const start of [true, false]) {
    for (const sequence of orders(EVENTS)) {
      const trail = `${start ? 'connected' : 'not connected'}: ${sequence.join(', ')}`;
      if (seen.has(trail)) continue;
      seen.add(trail);
      let connected = start;
      const stay = fresh(connected);
      const frozen = new Map();
      sequence.forEach((event, i) => {
        if (event === 'toggle') { connected = !connected; connect(connected); }
        if (event === 'credit') creditCheque(stay, 50000, '2026-11-25T08:00:00.000Z'); // date-literal-ok — the fixture's credit day
        const month = { exportNovember: '2026-11', exportDecember: '2026-12' }[event];
        if (month) {
          download(month, AT[i]);
          frozen.set(month, entriesOf(stay, month));
        }
        for (const [key, content] of frozen) assert.deepEqual(entriesOf(stay, key), content, `${key} moved — ${trail} (step ${i})`);
        const all = booked(stay);
        assert.equal(all.length + (awaited(stay) ? 1 : 0), 1, `booked ${JSON.stringify(all)}, awaited ${awaited(stay)} — ${trail} (step ${i})`);
      });
    }
  }
});
