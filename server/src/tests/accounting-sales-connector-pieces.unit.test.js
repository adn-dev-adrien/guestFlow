// specs/accounting/accounting-sales-connector.md rules 20-24 — `pieceRef`: unique, stable, built from what identifies the entry; every form of the table.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment', 'accounting-export'])) return;

const { goldenSalesDb, goldenMonths, addMolliePaidDirectStay } = require('./accountingSalesConnectorFixture');
const { buildSalesExport } = require('../plugins/online-payment/reconciliation/salesExport');
const { createSalesExportReader } = require('../plugins/online-payment/reconciliation/salesExportReader');
const { coreOf, SETTINGS } = require('./accountingSalesConnectorFixture');
const { createContext } = require('../plugins/sdk/createContext');
const registry = require('../plugins/sdk/registry');

const golden = goldenSalesDb();
registry.configure({ isActive: () => true, allows: () => true });
const { db } = golden;

const DAY = '2027-06-20'; // date-literal-ok — a pure builder input: the day of an entry
const DAY_TWO = '2027-06-27'; // date-literal-ok — a pure builder input: a second paid day of the same document
const MONTH = '2027-06';

const ROWS = [
  { role: 'client', cells: ['', '', '', 'VT', '', 'X', 'CX', 10, 0] },
  { role: 'revenue', cells: ['', '', '', 'VT', '', 'X', '70600000', 0, 10] },
];
const resolvedOf = (over = {}) => ({ reservationNumber: '202611045', paymentIds: [], ledgerKey: null, invoiceNumber: null, documentCode: null, documentOrdinal: 1, ...over });
const entryOf = (identity, resolved = {}) => ({
  identity: { reservationId: 7, kind: 'balance', direction: null, paidDate: DAY, clientAccount: 'CX', clientLabel: 'X', ...identity },
  rows: ROWS,
  resolved: resolvedOf(resolved),
});
const refsOf = (entries, month = MONTH) => buildSalesExport({ month, entries }).entries.map((entry) => entry.pieceRef);

test('rule 22 — each form of a stay entry: the reservation number, the code, the entry\'s month', () => {
  const forms = [
    [{ kind: 'deposit' }, '202611045-ACPT-2706'],
    [{ kind: 'balance' }, '202611045-SOLDE-2706'],
    [{ kind: 'installment', installmentNumber: 2 }, '202611045-ECH2-2706'],
    [{ kind: 'complement' }, '202611045-COMPL-2706'],
    [{ kind: 'endOfStayComplement' }, '202611045-COMPF-2706'],
    [{ kind: 'midStayComplement' }, '202611045-COMPM-2706'],
    [{ kind: 'refund', direction: 'refund', refundId: 17 }, '202611045-AV17-2706'],
    [{ kind: 'discount', direction: 'discount' }, '202611045-REM-2706'],
    [{ kind: 'tip', direction: 'tip' }, '202611045-PB-2706'],
    [{ kind: 'penalty', direction: 'penalty' }, '202611045-PEN-2706'],
    [{ kind: 'taxFall', direction: 'taxFall' }, '202611045-TS-2706'],
  ];
  forms.forEach(([identity, expected]) => assert.deepEqual(refsOf([entryOf(identity)]), [expected]));
});

test('rule 22 — two entries of the month with the same reference: the second and the next get -2, -3, in the stream\'s order', () => {
  assert.deepEqual(refsOf([entryOf({}), entryOf({}), entryOf({}), entryOf({ kind: 'deposit' })]), [
    '202611045-SOLDE-2706', '202611045-SOLDE-2706-2', '202611045-SOLDE-2706-3', '202611045-ACPT-2706',
  ]);
});

test('rule 23 — a compensation is IND<id>-<YYMM>, even when its stay is gone', () => {
  assert.deepEqual(refsOf([entryOf({ kind: 'compensation', direction: 'compensation', compensationId: 9 }, { reservationNumber: null })]), ['IND9-2706']);
});

test('rules 21, 23 — a sale outside a stay: the invoice number, then -2, -3 on the next paid days; its avoir -AV-<YYMMDD>, its tip -PB<id>; without an invoice VHS<id>-<YYMMDD>', () => {
  const sale = (over, resolved) => entryOf({ reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: `standalone:12:${DAY}`, ...over }, { reservationNumber: null, documentCode: 'VHS12', ...resolved });
  assert.deepEqual(refsOf([
    sale({}, { invoiceNumber: 'F-2026-020' }),
    sale({ paidDate: DAY_TWO }, { invoiceNumber: 'F-2026-020', documentOrdinal: 2 }),
    sale({ paidDate: DAY_TWO }, { invoiceNumber: 'F-2026-020', documentOrdinal: 3 }),
    sale({ standaloneRole: 'refund', standaloneKey: `standalone:12:${DAY}:refund` }, { invoiceNumber: 'F-2026-020' }),
    sale({ standaloneRole: 'tip', standaloneKey: `standalone:12:${DAY}:tip:7` }, { invoiceNumber: 'F-2026-020' }),
    sale({}, {}),
    sale({ standaloneRole: 'refund', standaloneKey: `standalone:12:${DAY}:refund` }, {}),
    sale({ standaloneRole: 'tip', standaloneKey: `standalone:12:${DAY}:tip:7` }, {}),
  ]), ['F-2026-020', 'F-2026-020-2', 'F-2026-020-3', 'F-2026-020-AV-270620', 'F-2026-020-PB7', 'VHS12-270620', 'VHS12-AV-270620', 'VHS12-PB7']);
});

test('rule 23 — a session sold on the website keeps its CSV « Pièce »', () => {
  const sale = entryOf({ reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: `standalone:13:${DAY}`, piece: 'F-2026-031' }, { reservationNumber: null, documentCode: 'VHS13', invoiceNumber: 'F-2026-031' });
  assert.deepEqual(refsOf([sale]), ['F-2026-031']);
});

test('rule 23b — the Mollie journal: a paid link on its stay or its sale, a credit, its fees', () => {
  const mollie = (identity, resolved) => entryOf({ kind: 'mollie', direction: 'mollie', ...identity }, resolved);
  assert.deepEqual(refsOf([
    mollie({ mollieKind: 'link' }, {}),
    mollie({ mollieKind: 'link', reservationId: null }, { reservationNumber: null, documentCode: 'VHS31' }),
    mollie({ mollieKind: 'link', reservationId: null }, { reservationNumber: null, documentCode: 'VHS31', invoiceNumber: 'F-2026-020' }),
    mollie({ mollieKind: 'credit', settlementReference: 'MOL-12345' }, {}),
    mollie({ mollieKind: 'cost', settlementReference: 'MOL-12345' }, {}),
    mollie({ mollieKind: 'cost', settlementReference: 'MOL-12345' }, {}),
  ]), ['202611045-MOLL-2706', 'VHS31-MOLL-2706', 'F-2026-020-MOLL-2706', 'MOLV-MOL-12345', 'MOLF-MOL-12345', 'MOLF-MOL-12345-2']);
});

test('rule 24 — a reference is latin-1, without a space or a semicolon, and at most 24 characters: a longer one leaves its entry out', () => {
  const told = [];
  const body = buildSalesExport({
    month: MONTH,
    entries: [
      entryOf({}, { reservationNumber: 'A B;C' }),
      entryOf({}, { reservationNumber: '123456789012345678' }),
      entryOf({}, { reservationNumber: 'Œ1' }),
    ],
    log: (message) => told.push(message),
  });
  assert.deepEqual(body.entries.map((e) => e.pieceRef), ['ABC-SOLDE-2706']);
  assert.equal(told.length, 2);
  body.entries.forEach((entry) => { assert.ok(entry.pieceRef.length <= 24); assert.ok(!/[\s;]/.test(entry.pieceRef)); });
});

test('rules 20, 24 — over every month of the golden journal (the Mollie one included): unique, stable from one call to the next, latin-1, at most 24 characters', () => {
  const stay = addMolliePaidDirectStay(db);
  const mollie = createContext('fixture-mollie-pieces', { db });
  mollie.journalEntries(() => ({
    entries: [
      { kind: 'link', date: '2027-09-18', amountCents: 96600, reservationId: stay.id, client: { firstName: 'Camille', lastName: 'Martin' }, libelle: 'Camille Martin', ledgerKey: 'balance', saleKey: null }, // date-literal-ok — the golden September
      { kind: 'credit', date: '2027-09-21', amountCents: 96600, reservationId: null, settlementReference: 'MOL-12345', qontoReference: 'qonto-ref-abcdef', libelle: 'VERSEMENT MOLLIE' }, // date-literal-ok — the golden September
    ],
    unattached: [],
    clearing: null,
  }));
  try {
    const seen = new Set();
    let total = 0;
    goldenMonths().forEach((month) => {
      const first = golden.bodyOf(month).entries.map((e) => e.pieceRef);
      const second = golden.bodyOf(month).entries.map((e) => e.pieceRef);
      assert.deepEqual(first, second, `${month}: the same entry gets the same reference on every call`);
      first.forEach((ref) => {
        assert.ok(!seen.has(ref), `${ref} is unique across months`);
        seen.add(ref);
        assert.ok(ref.length <= 24 && !/[\s;]/.test(ref) && !/[^\x00-\xff]/.test(ref), ref); // eslint-disable-line no-control-regex
        total += 1;
      });
    });
    assert.ok(total >= 10, `the golden journal feeds the check (${total})`);
  } finally { registry.discard('fixture-mollie-pieces'); }
});

test('rules 20, 22 — a stay entry\'s reference does not depend on the other entries of the month', () => {
  const alone = golden.bodyOf('2027-06').entries.find((e) => e.reservationNumber === 'GF-2027-101'); // date-literal-ok — a golden month
  assert.ok(alone);
  assert.equal(alone.pieceRef, 'GF-2027-101-SOLDE-2706');
});

// ---- a document paid on several days, through the reader --------------------------------------------------------------

const insertSale = (id, invoice) => db.prepare("INSERT INTO standalone_sales (id, soldAt, customerName, status, invoiceNumber, totalCents) VALUES (?, ?, 'Client Exemple', 'paid', ?, 0)")
  .run(id, `${DAY}T10:00:00Z`, invoice);
const insertPayment = (id, saleId, paidAt) => db.prepare(`INSERT INTO standalone_sale_payments (id, saleId, paidAt, tendersJson, receivedCents)
  VALUES (?, ?, ?, ?, 1000)`).run(id, saleId, paidAt, JSON.stringify([{ method: 'transfer', amountCents: 1000 }]));

function standaloneEntry(saleId, day, over = {}) {
  return {
    identity: { reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: `standalone:${saleId}:${day}`, paidDate: day, piece: '', clientAccount: 'CX', clientLabel: 'X', ...over },
    rows: ROWS,
  };
}

test('rules 18b, 21 — an invoice paid on two days: the first day keeps the bare number, the next -2, whatever the order the entries come in', () => {
  insertSale(901, 'F-2026-020');
  insertPayment(9011, 901, `${DAY}T09:00:00Z`);
  insertPayment(9012, 901, `${DAY_TWO}T09:00:00Z`);
  insertSale(902, null);
  insertPayment(9021, 902, `${DAY}T09:00:00Z`);
  const provider = { salesOfMonth: () => ({ refusal: null, entries: [standaloneEntry(901, DAY_TWO), standaloneEntry(901, DAY), standaloneEntry(902, DAY)] }) };
  const reader = createSalesExportReader({ db, settings: SETTINGS, core: coreOf(db), journal: () => provider });
  const body = buildSalesExport({ month: MONTH, entries: reader.read(MONTH).entries });
  assert.deepEqual(body.entries.map((e) => e.pieceRef), ['F-2026-020-2', 'F-2026-020', 'VHS902-270620']);
  assert.deepEqual(body.entries.map((e) => e.invoice), [{ number: 'F-2026-020', hasPdf: false }, { number: 'F-2026-020', hasPdf: false }, null]);
  assert.deepEqual(body.entries.map((e) => e.ledgerKey), ['standalone-901', 'standalone-901', 'standalone-902']);
});

test('rules 14, 15, 24 — labels are latin-1 as in the CSV: a typographic apostrophe and a ligature are transliterated', () => {
  db.prepare("UPDATE clients SET firstName = 'Œdipe', lastName = 'O’Neil' WHERE id = 1").run();
  const entry = golden.bodyOf('2027-06').entries[0]; // date-literal-ok — a golden month
  assert.equal(entry.label, 'OEDIPE O\'NEIL');
  assert.equal(entry.client.label, 'O\'NEIL OEdipe');
  assert.equal(entry.client.account, require('../plugins/accounting-export/accountPlan').buildClientAccount('O’Neil'));
  assert.ok(!/[^\x00-\xff]/.test(JSON.stringify(entry).replace(/\\u[0-9a-f]{4}/gi, ''))); // eslint-disable-line no-control-regex
});
