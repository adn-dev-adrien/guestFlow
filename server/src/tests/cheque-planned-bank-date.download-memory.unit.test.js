// specs/payments/cheque-planned-bank-date.md rule 23 — what the downloads are known to hold: by their content, or by their day when the
// content is not known.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export'])) return;
const { db, settlements, connect } = require('./chequePlannedBankDateFixture');
const downloads = require('../domains/payments/models/accountingDownloadsModel');
const service = require('../domains/payments/utils/paymentSettlementService');

const stamp = (value) => db.prepare(`INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('accounting-export', 'lastCsvExport', ?)
  ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(value));
const forget = () => db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export'").run();
const epoch = (iso) => Date.parse(`${iso}T10:00:00Z`);
const newStay = () => Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice, depositAmount, balanceAmount,
    balancePaid, balancePaidDate) VALUES (1, 1, '2026-11-05', '2026-11-08', 'direct', 2, 500, 0, 500, 1, '2026-11-20')`).run().lastInsertRowid); // date-literal-ok: fixed stay
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const cheque = [{ method: 'cheque', amountCents: 50000, plannedBankDate: '2026-12-10' }]; // date-literal-ok: a fixed planned day
const asCheque = (id) => service.prepare({ tenders: cheque, dueCents: 50000, reservationId: id, target: { kind: 'bucket', buckets: ['balance'] }, date: '2026-11-20' }); // date-literal-ok: the received day

test('a month downloaded before the files were described keeps the latest day any stamp knows', () => {
  forget();
  stamp({ month: '2026-11', at: '2026-12-02T09:00', exports: { '2026-11': epoch('2026-11-10') } }); // date-literal-ok: two older stamps
  assert.equal(downloads.months(db)['2026-11'].at, '2026-12-02'); // date-literal-ok: the later of the two
});

test('money un-paid after such a download cannot be written again as a cheque', () => {
  forget();
  connect(false);
  stamp({ exports: { '2026-11': epoch('2026-12-02') } }); // date-literal-ok: November downloaded by an older version
  const id = newStay();
  const row = rowOf(id);
  assert.equal(service.takeBackReconciledRefusal(row, { balancePaid: 0, balancePaidDate: null }), null);
  db.prepare('UPDATE reservations SET balancePaid = 0, balancePaidDate = NULL WHERE id = ?').run(id);
  const refused = asCheque(id);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /export comptable de novembre/);
});

test('a dated cheque un-paid after such a download was in no file: it is recorded again', () => {
  forget();
  connect(false);
  stamp({ exports: { '2026-11': epoch('2026-12-02') } }); // date-literal-ok: November downloaded by an older version
  const id = newStay();
  db.prepare('UPDATE reservations SET balancePaid = 0, balancePaidDate = NULL WHERE id = ?').run(id);
  const record = () => {
    const prepared = asCheque(id);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    db.prepare("UPDATE reservations SET balancePaid = 1, balancePaidDate = '2026-11-20' WHERE id = ?").run(id); // date-literal-ok: the received day
    service.record({
      reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: '2026-11-20', prepared, parts: [{ kind: 'balance', key: 'balance', amountCents: 50000 }], // date-literal-ok: the received day
    });
  };
  record();
  assert.equal(service.takeBackReconciledRefusal(rowOf(id), { balancePaid: 0, balancePaidDate: null }), null);
  db.prepare('UPDATE reservations SET balancePaid = 0, balancePaidDate = NULL WHERE id = ?').run(id);
  settlements.sync(id);
  record();
});

test('a file of known content is read by its content: money it does not hold may become a cheque', () => {
  forget();
  const id = newStay();
  stamp({ cheques: { '2026-11': { at: '2026-12-02', list: [], held: {} } } }); // date-literal-ok: a described download
  assert.equal(asCheque(id).ok, true, JSON.stringify(asCheque(id)));
  stamp({ cheques: { '2026-11': { at: '2026-12-02', list: [], held: { [`${id}|balance`]: 50000 } } } }); // date-literal-ok: the same, holding it
  assert.equal(asCheque(id).ok, false);
});

test('a refund is taken off what the file holds of a sale, a kept surplus and a tip are no payment', () => {
  forget();
  const entry = (role, ttc) => ({ direction: 'standalone', standaloneRole: role, standaloneKey: `standalone:7:2026-11-20:${role || 'sale'}`, encaissementTtc: ttc, paidDate: '2026-11-20' }); // date-literal-ok: entries of a fixed day
  const after = downloads.chequesAfter(db, '2026-11', '2026-12-02', [entry(null, 20), entry('refund', 5), entry('tip', 3)]); // date-literal-ok: the download day
  assert.deepEqual(after['2026-11'].held, { 'sale:7': 1500 });
});

test('the month in progress is never closed to a new date; a past downloaded one is', () => {
  forget();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  stamp({ cheques: { [today.slice(0, 7)]: { at: today, list: [], held: {} }, '2026-11': { at: '2026-12-02', list: [], held: {} } } }); // date-literal-ok: a past month
  assert.equal(downloads.closedMonth(db, today), null);
  assert.equal(downloads.closedMonth(db, '2026-11-20'), '2026-11'); // date-literal-ok: a past month
  assert.equal(settlements.listFor(0).length, 0);
});

test('« Modifier » on an installment keeps its method in step: a cheque turned into « CB », several lines turned into one cheque', () => {
  forget();
  const id = newStay();
  const installments = require('../domains/payments/models/installmentsModel');
  installments.replacePlan(id, [{ number: 1, dueDate: '2026-11-20', amountCents: 50000 }], 50000); // date-literal-ok: fixed installment
  const [installment] = installments.listFor(id);
  installments.markPaid(installment.id, { paidDate: '2026-11-20', method: 'cheque' }); // date-literal-ok: fixed day
  const prepared = service.prepare({ tenders: cheque, dueCents: 50000, date: '2026-11-20' }); // date-literal-ok: the received day
  const { settlementId } = service.record({
    reservationId: id, targetKind: 'installment', targetKey: installment.id, paidDate: '2026-11-20', prepared, // date-literal-ok: fixed day
    parts: [{ kind: 'installment', key: installment.id, amountCents: 50000 }],
  });
  const modify = (tenders) => service.modify({ reservationId: id, settlementId, date: '2026-11-20', tenders }); // date-literal-ok: fixed day
  assert.equal(modify([{ method: 'card', amountCents: 50000 }]).ok, true);
  assert.equal(installments.findById(installment.id).paidMethod, 'card');
  assert.equal(modify([{ method: 'card', amountCents: 20000 }, { method: 'cash', amountCents: 30000 }]).ok, true);
  assert.equal(installments.findById(installment.id).paidMethod, 'mixed');
  assert.equal(modify(cheque).ok, true);
  assert.equal(installments.findById(installment.id).paidMethod, 'cheque');
});

test('a payment of one line never reads « plusieurs moyens »', () => {
  const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
  const id = newStay();
  const prepared = service.prepare({ tenders: [{ method: 'card', amountCents: 50000 }], dueCents: 50000, date: '2026-11-20' }); // date-literal-ok: fixed day
  service.record({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: '2026-11-20', prepared, parts: [{ kind: 'balance', key: 'balance', amountCents: 50000 }], // date-literal-ok: fixed day
  });
  const row = buildLedger({ row: rowOf(id), settlements: settlements.listFor(id), today: '2026-12-01' }).rows.find((r) => r.key === 'balance'); // date-literal-ok: a fixed today
  assert.match(row.stateLabel, /· CB$/);
});
