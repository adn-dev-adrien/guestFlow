// specs/accounting/accounting-sales-connector.md rules 7-11, 19 — the `/sales` lines ARE the CSV's rows: same entries, same order, same accounts, same cents,
// every entry balanced, integer cents, a date in the month. Read over every month of the VAT golden database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'accounting-export'])) return;

const { goldenSalesDb, goldenMonths, addMolliePaidDirectStay } = require('./accountingSalesConnectorFixture');
const { createContext } = require('../plugins/sdk/createContext');
const registry = require('../plugins/sdk/registry');
const { COLUMN } = require('../plugins/online-payment/reconciliation/salesExport');
const { monthEntries, create: createController } = require('../plugins/accounting-export/controller');
const { create: createModel } = require('../plugins/accounting-export/accountingModel');
const { createAccountSettings, readTtcSplitFrom } = require('../plugins/accounting-export/settings');
const { csvJournal } = require('../plugins/accounting-export/accountingExport');
const { buildSalesExport } = require('../plugins/online-payment/reconciliation/salesExport');

const golden = goldenSalesDb();
registry.configure({ isActive: () => true, allows: () => true });
const { db } = golden;
const plan = () => ({ ...createAccountSettings(db).read(), ttcSplitFrom: readTtcSplitFrom(db) });
const paramsOf = (month) => ({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
const csvRowsOf = (month) => csvJournal.buildRows(monthEntries(createModel(db), paramsOf(month), plan()), plan());
const cents = (euros) => Math.round(Number(euros) * 100);

// What a contract line is, read back from a CSV row (the customer row is `411` + the client code).
const lineFromRow = (row) => (String(row[COLUMN.account]).startsWith('C')
  ? { account: '411', aux: String(row[COLUMN.account]) }
  : { account: String(row[COLUMN.account]), aux: null });

const months = goldenMonths();

test('the connector reads the CSV\'s columns where the CSV writes them', () => {
  const headers = csvJournal.CSV_HEADERS;
  assert.equal(headers[COLUMN.journal], 'Journal');
  assert.equal(headers[COLUMN.label], "Libellé de l'écriture");
  assert.equal(headers[COLUMN.account], 'Compte');
  assert.equal(headers[COLUMN.debit], 'Débit');
  assert.equal(headers[COLUMN.credit], 'Crédit');
});

test('rules 7, 8, 9 — every month: the lines are the CSV rows one for one, in the CSV\'s order, with the same accounts and cents', () => {
  let compared = 0;
  months.forEach((month) => {
    const rows = csvRowsOf(month);
    const lines = golden.bodyOf(month).entries.flatMap((entry) => entry.lines);
    assert.equal(lines.length, rows.length, month);
    rows.forEach((row, index) => {
      const expected = lineFromRow(row);
      assert.deepEqual([lines[index].account, lines[index].aux], [expected.account, expected.aux], `${month} line ${index}`);
      assert.equal(lines[index].debitCents, cents(row[COLUMN.debit]), `${month} line ${index} debit`);
      assert.equal(lines[index].creditCents, cents(row[COLUMN.credit]), `${month} line ${index} credit`);
      compared += 1;
    });
  });
  assert.ok(compared >= 20, `the golden journal must feed the comparison (${compared} lines)`);
});

test('rule 7 — the CSV the route writes carries the same rows: the file\'s cells, parsed back, are the lines', () => {
  const controller = createController(createModel(db), { plan });
  const nonEmpty = months.filter((month) => golden.bodyOf(month).entries.length > 0);
  assert.ok(nonEmpty.length >= 5);
  nonEmpty.forEach((month) => {
    const res = { statusCode: 200, body: null, headers: {}, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; return this; }, send(b) { this.body = b; return this; } };
    controller.salesCsv({ query: paramsOf(month), headers: {} }, res);
    assert.equal(res.statusCode, 200);
    const records = res.body.toString('latin1').split(/\r?\n/).filter(Boolean).slice(1).map((line) => line.split(';'));
    const lines = golden.bodyOf(month).entries.flatMap((entry) => entry.lines);
    assert.equal(records.length, lines.length, month);
    records.forEach((record, index) => {
      const account = record[COLUMN.account].replace(/"/g, '');
      assert.equal(lines[index].aux || lines[index].account, account, `${month} line ${index}`);
      assert.equal(lines[index].debitCents, cents(record[COLUMN.debit].replace(',', '.')), `${month} line ${index} debit`);
      assert.equal(lines[index].creditCents, cents(record[COLUMN.credit].replace(',', '.')), `${month} line ${index} credit`);
    });
  });
});

test('rules 7, 25 — one entry per CSV entry, in the stream\'s order, with the date it is journalled on and the CSV\'s journal code', () => {
  months.forEach((month) => {
    const stream = monthEntries(createModel(db), paramsOf(month), plan());
    const body = golden.bodyOf(month);
    assert.equal(body.entries.length, stream.length, month);
    body.entries.forEach((entry, index) => {
      assert.equal(entry.date, stream[index].paidDate, month);
      assert.equal(entry.journal, 'VT');
    });
    assert.deepEqual(Object.keys(body), ['version', 'month', 'entries']);
    assert.equal(body.version, 1);
    assert.equal(body.month, month);
  });
});

test('rules 9, 10, 13, 19 — every entry is balanced, in integer cents, no negative, every line with an account, a date in its month; none is left out', () => {
  const left = [];
  let entries = 0;
  months.forEach((month) => {
    const stream = monthEntries(createModel(db), paramsOf(month), plan());
    const body = golden.bodyOf(month, (message) => left.push(message));
    assert.equal(body.entries.length, stream.length, `${month}: no entry left out`);
    body.entries.forEach((entry) => {
      entries += 1;
      assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(entry.date.slice(0, 7), month);
      assert.ok(entry.pieceRef);
      assert.ok(entry.lines.length >= 2);
      entry.lines.forEach((line) => {
        assert.ok(line.account, 'an account');
        assert.ok(Number.isInteger(line.debitCents) && Number.isInteger(line.creditCents));
        assert.ok(line.debitCents >= 0 && line.creditCents >= 0);
      });
      const sum = (key) => entry.lines.reduce((total, line) => total + line[key], 0);
      assert.equal(sum('debitCents'), sum('creditCents'), `${month} ${entry.pieceRef}`);
    });
  });
  assert.deepEqual(left, []);
  assert.ok(entries >= 8, `the golden journal holds entries (${entries})`);
});

test('rule 8 — a platform-paid stay carries its commission line like any other, on the commission account', () => {
  const body = golden.bodyOf(months.find((month) => golden.bodyOf(month).entries.some((e) => e.lines.some((l) => l.account.startsWith('622')))));
  const paid = body.entries.find((entry) => entry.lines.some((line) => line.account.startsWith('622')));
  const commission = paid.lines.find((line) => line.account.startsWith('622'));
  assert.ok(commission.debitCents > 0 && commission.creditCents === 0 && commission.aux === null);
  assert.equal(paid.lines[0].account, '411');
  assert.match(paid.lines[0].aux, /^C[A-Z]+$/);
});

test('rule 9 — a row that would be negative is written on the other side with its absolute value', () => {
  const entry = {
    identity: { reservationId: 101, kind: 'balance', direction: null, paidDate: '2027-06-20', clientAccount: 'CX', clientLabel: 'X' }, // date-literal-ok — pure builder input
    rows: [
      { role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 18, 0] },
      { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', -4, 14] },
    ],
    resolved: { reservationNumber: 'A1', paymentIds: [], ledgerKey: 'balance', invoiceNumber: null, documentCode: null, documentOrdinal: 1 },
  };
  const [built] = buildSalesExport({ month: '2027-06', entries: [entry] }).entries;
  assert.deepEqual(built.lines.map((l) => [l.debitCents, l.creditCents]), [[1800, 0], [0, 1800]]);
});

test('rule 19 — an entry the tool would reject is left out and told, never sent', () => {
  const told = [];
  const base = (over) => ({
    identity: { reservationId: 101, kind: 'balance', direction: null, paidDate: '2027-06-20', clientAccount: 'CX', clientLabel: 'X', ...over }, // date-literal-ok — pure builder input
    rows: [{ role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 10, 0] }, { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', 0, 10] }],
    resolved: { reservationNumber: 'A1', paymentIds: [], ledgerKey: 'balance', invoiceNumber: null, documentCode: null, documentOrdinal: 1 },
  });
  const unbalanced = base({});
  unbalanced.rows[1].cells[COLUMN.credit] = 9.99;
  const noAccount = base({});
  noAccount.rows[1].cells[COLUMN.account] = undefined;
  const halfCent = base({});
  halfCent.rows[0].cells[COLUMN.debit] = 10.005;
  const outOfMonth = base({ paidDate: '2027-07-01' }); // date-literal-ok — pure builder input
  const noPiece = base({ kind: 'mystery' });
  const kept = base({});
  const out = buildSalesExport({ month: '2027-06', entries: [unbalanced, noAccount, halfCent, outOfMonth, noPiece, kept], log: (m) => told.push(m) });
  assert.equal(out.entries.length, 1);
  assert.equal(told.length, 5);
});

test('rule 7 — the Mollie journal is included, on its own journal code, and follows the bank-line setting of the CSV', () => {
  const stay = addMolliePaidDirectStay(db);
  const mollie = createContext('fixture-mollie', { db });
  mollie.journalEntries(() => ({
    entries: [
      { kind: 'link', date: '2027-09-18', amountCents: 96600, reservationId: stay.id, client: { firstName: 'Camille', lastName: 'Martin' }, libelle: 'Camille Martin', ledgerKey: 'balance', saleKey: null }, // date-literal-ok — the golden September
      { kind: 'credit', date: '2027-09-21', amountCents: 96600, reservationId: null, settlementReference: 'MOL-12345', qontoReference: 'qonto-ref-abcdef', libelle: 'VERSEMENT MOLLIE' }, // date-literal-ok — the golden September
      { kind: 'cost', date: '2027-09-21', amountCents: 1200, reservationId: null, settlementReference: 'MOL-12345', qontoReference: 'qonto-ref-abcdef', libelle: 'FRAIS MOLLIE' }, // date-literal-ok — the golden September
    ],
    unattached: [],
    clearing: null,
  }));
  try {
    const month = '2027-09';
    const withBank = golden.bodyOf(month).entries.filter((entry) => entry.journal === 'MO');
    assert.deepEqual(withBank.map((e) => e.pieceRef), ['GF-2027-110-MOLL-2709', 'MOLV-MOL-12345', 'MOLF-MOL-12345']);
    assert.deepEqual(withBank[0].paymentIds, [stay.molliePaymentId]);
    assert.equal(withBank[0].ledgerKey, 'balance');
    assert.deepEqual([withBank[0].reservationId, withBank[0].reservationNumber], [stay.id, 'GF-2027-110']);
    assert.equal(withBank[1].ledgerKey, null);
    assert.deepEqual(withBank[1].paymentIds, []);
    assert.deepEqual(withBank[1].lines.map((l) => l.account), ['51200000', '46720000']);
    const csvMollieRows = csvRowsOf(month).filter((row) => row[COLUMN.journal] === 'MO');
    assert.equal(withBank.flatMap((e) => e.lines).length, csvMollieRows.length);
    // The sales journal's own entries stay on `VT`.
    assert.ok(golden.bodyOf(month).entries.some((entry) => entry.journal === 'VT'));

    db.prepare("INSERT OR REPLACE INTO plugin_settings (plugin_id, key, value) VALUES ('accounting-export', 'mollieExportBank', '0')").run();
    const withoutBank = golden.bodyOf(month).entries.filter((entry) => entry.journal === 'MO');
    assert.deepEqual(withoutBank.map((e) => e.pieceRef), ['GF-2027-110-MOLL-2709', 'MOLF-MOL-12345']);
    assert.equal(withoutBank.flatMap((e) => e.lines).length, csvRowsOf(month).filter((row) => row[COLUMN.journal] === 'MO').length);
  } finally {
    db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export' AND key = 'mollieExportBank'").run();
    registry.discard('fixture-mollie');
  }
});
