// specs/payments/cheque-planned-bank-date.md rule 23 — over any sequence of corrections and downloads, a payment is in one month's file at
// most, and every payment still on the stay is booked once or pending. Seeded: a failure prints its sequence.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export'])) return;
const {
  db, connect, settlements, creditCheque, uncredit,
} = require('./chequePlannedBankDateFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { journalEntries } = require('../domains/finance/utils/accounting/accountingOutput');
const createAccountingModel = require('../plugins/accounting-export/accountingModel').create;
const { storeLastCsvExport } = require('../plugins/accounting-export/settings');

const BUCKETS = ['deposit', 'balance'];
const DUE = 50000;
const MONTHS = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']; // date-literal-ok: a closed range of fixed months
const RECEIVED = ['2026-11-05', '2026-11-30', '2026-12-05', '2026-12-20']; // date-literal-ok: received days, all past for good
const PLANNED = ['2026-11-30', '2026-12-01', '2026-12-10', '2027-01-15']; // date-literal-ok: planned days of the fixed months

const entriesOf = (month) => journalEntries({ month: Number(month.slice(5)), year: Number(month.slice(0, 4)) }, createAccountingModel(db));

function newStay() {
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice,
      depositAmount, balanceAmount) VALUES (1, 1, '2026-11-05', '2026-11-08', 'direct', 2, 1000, 500, 500)`).run().lastInsertRowid); // date-literal-ok: fixed stay
  return { id };
}

const linesOf = (chequeCents, planned) => [
  ...(chequeCents > 0 ? [{ method: 'cheque', amountCents: chequeCents, plannedBankDate: planned }] : []),
  ...(chequeCents < DUE ? [{ method: 'transfer', amountCents: DUE - chequeCents }] : []),
];
const settlementOf = (stay, bucket) => settlements.listFor(stay.id).find((s) => s.parts.some((p) => p.kind === bucket));

function record(stay, bucket, date, lines) {
  const prepared = service.prepare({ tenders: lines, dueCents: DUE, reservationId: stay.id, target: { kind: 'bucket', buckets: [bucket] }, date });
  if (!prepared.ok) return false;
  db.prepare(`UPDATE reservations SET ${bucket}Paid = 1, ${bucket}PaidDate = ? WHERE id = ?`).run(date, stay.id);
  return service.record({
    reservationId: stay.id, targetKind: 'bucket', targetKey: bucket, paidDate: date, prepared, parts: [{ kind: bucket, key: bucket, amountCents: DUE }],
  }).ok;
}

function sequence(seed) {
  let state = seed;
  const rnd = (n) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor(state / 65536) % n; };
  const pick = (list) => list[rnd(list.length)];
  db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'accounting-export'").run();
  db.prepare('DELETE FROM reservations').run();
  db.prepare('DELETE FROM bank_reconciliation_lines').run();
  let connected = rnd(2) === 1;
  connect(connected);
  const stay = newStay();
  const trail = [`seed ${seed} connected ${connected}`];
  for (const bucket of BUCKETS) {
    const chequeCents = pick([DUE, DUE, 30000, 0]);
    const date = pick(RECEIVED);
    assert.equal(record(stay, bucket, date, linesOf(chequeCents, pick(PLANNED.filter((day) => day >= date)))), true);
    trail.push(`${bucket} ${chequeCents} on ${date}`);
  }

  const files = {}; // bucket → month → the most cents a file of that month held
  const credits = {};
  const takenBack = {}; // bucket → the cents handed back on the cancelled stay
  let clock = Date.parse('2026-12-01T09:00:00Z'); // date-literal-ok: the simulated clock of the downloads

  for (let step = 0; step < 12; step += 1) {
    clock += rnd(12) * 864e5;
    const bucket = pick(BUCKETS.filter((b) => !(b in takenBack)).concat(BUCKETS.length === Object.keys(takenBack).length ? BUCKETS : []));
    const current = settlementOf(stay, bucket);
    const cheque = current && current.tenders.find((t) => t.method === 'cheque');
    const op = bucket in takenBack ? 8 : rnd(10);
    if (op === 0) {
      connected = !connected;
      connect(connected);
      trail.push(`connected ${connected}`);
    } else if (op === 1 && cheque && !credits[bucket]) {
      const day = new Date(clock - rnd(20) * 864e5).toISOString();
      credits[bucket] = creditCheque({ id: stay.id, ledgerKey: `settlement-${current.id}-cheque` }, cheque.amountCents, day);
      trail.push(`credit ${bucket} ${day.slice(0, 10)}`);
    } else if (op === 2 && credits[bucket]) {
      uncredit(credits[bucket]);
      delete credits[bucket];
      trail.push(`uncredit ${bucket}`);
    } else if (op === 3 && current && !credits[bucket]) {
      // Another method, or another share of the cheque; and, for a cheque, another received day.
      const chequeCents = pick([DUE, 30000, 0]);
      const date = cheque && rnd(2) ? pick(RECEIVED) : current.paidDate;
      const res = service.modify({
        reservationId: stay.id, settlementId: current.id, date, tenders: linesOf(chequeCents, cheque && cheque.plannedBankDate >= date ? cheque.plannedBankDate : pick(PLANNED.filter((day) => day >= date))),
      });
      trail.push(`modify ${bucket} ${chequeCents} on ${date}: ${res.ok ? 'ok' : res.error}`);
    } else if (op === 4 && current && !credits[bucket]) {
      // Taken back and recorded again with the same money, the cheque on another received day.
      settlements.removeByIds(stay.id, [current.id]);
      db.prepare(`UPDATE reservations SET ${bucket}Paid = 0, ${bucket}PaidDate = NULL WHERE id = ?`).run(stay.id);
      // The same money, or — never less of it by cheque — another share of it on a cheque: refused when a file already writes it otherwise.
      const same = current.tenders.map((t) => ({ method: t.method, amountCents: t.amountCents, plannedBankDate: t.plannedBankDate || undefined }));
      const chequeCents = cheque ? cheque.amountCents : 0;
      const more = pick([DUE, 30000].filter((c) => c > chequeCents).concat(chequeCents));
      // Money that is not a cheque stays on its day: moving it between months is any method's correction (spec §8).
      const date = cheque && cheque.amountCents === DUE ? pick(RECEIVED) : current.paidDate;
      // A cheque cannot be planned before it was received.
      const planned = cheque && cheque.plannedBankDate >= date ? cheque.plannedBankDate : PLANNED[3];
      for (const line of same) if (line.plannedBankDate) line.plannedBankDate = planned;
      if (more > chequeCents && record(stay, bucket, date, linesOf(more, planned))) {
        trail.push(`again ${bucket} with ${more} by cheque on ${date}`);
      } else {
        assert.equal(record(stay, bucket, date, same), true, `refused to record the same money again\n${trail.join('\n')}`);
        trail.push(`again ${bucket} on ${date}`);
      }
    } else if (op === 9 && cheque) {
      // The stay is cancelled and the cheque handed back — after its refund, if one was made first.
      db.prepare("UPDATE reservations SET kind = 'cancelled', cancelledAt = datetime('now') WHERE id = ?").run(stay.id);
      const refund = rnd(2) === 1;
      if (refund) db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc, method) VALUES (?, '2026-12-20', 1000, 'transfer')").run(stay.id); // date-literal-ok: a past refund
      let res = service.takeBackCheque({ reservationId: stay.id, settlementId: current.id });
      if (refund) {
        assert.equal(res.ok, false, `a refunded cheque was taken back\n${trail.join('\n')}`);
        db.prepare('DELETE FROM reservation_refunds WHERE reservationId = ?').run(stay.id);
        res = service.takeBackCheque({ reservationId: stay.id, settlementId: current.id });
      }
      if (res.ok) takenBack[bucket] = cheque.amountCents;
      trail.push(`take back ${bucket}${refund ? ' after a refund' : ''}: ${res.ok ? 'ok' : res.error}`);
    } else {
      const month = pick(MONTHS.slice(0, 5));
      const entries = entriesOf(month);
      storeLastCsvExport(db, month, new Date(clock), entries);
      for (const name of BUCKETS) {
        const cents = Math.round(entries.filter((e) => e.kind === name).reduce((sum, e) => sum + e.encaissementTtc * 100, 0));
        files[name] = files[name] || {};
        files[name][month] = Math.max(files[name][month] || 0, cents);
      }
      trail.push(`download ${month} at ${new Date(clock).toISOString().slice(0, 10)}`);
    }

    const all = MONTHS.flatMap(entriesOf);
    const pending = pendingCheques.pending(db).filter((c) => c.reservationId === stay.id).reduce((sum, c) => sum + c.amountCents, 0);
    const booked = Math.round(all.filter((e) => BUCKETS.includes(e.kind)).reduce((sum, e) => sum + e.encaissementTtc * 100, 0));
    const handedBack = Object.values(takenBack).reduce((sum, cents) => sum + cents, 0);
    assert.equal(booked + pending, DUE * BUCKETS.length - handedBack, `booked ${booked} + pending ${pending}\n${trail.join('\n')}`);
    for (const name of BUCKETS) {
      const exported = Object.values(files[name] || {}).reduce((sum, cents) => sum + cents, 0);
      assert.ok(exported <= DUE, `${name} in the files for ${exported}: ${JSON.stringify(files[name])}\n${trail.join('\n')}`);
    }
  }
}

test('seeded sequences of corrections and downloads never write a payment in two files, nor lose one', () => {
  for (let seed = 1; seed <= 160; seed += 1) sequence(seed * 7919);
});
