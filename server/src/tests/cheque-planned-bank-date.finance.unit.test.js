// specs/payments/cheque-planned-bank-date.md rules 24, 25 — a cheque the bank has not credited is still to come in, and the home reminds it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, settlements, connect, chequeStay, creditCheque, uncredit,
} = require('./chequePlannedBankDateFixture');
const financeModel = require('../domains/finance/models/financeModel');
const dashboard = require('../domains/finance/models/financeDashboardModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const chequesToDeposit = require('../domains/dashboard/controllers/chequesToDepositController');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const router = require('../domains/dashboard/routes/dashboard');
const { isReceptionAllowed } = require('../middleware/enforceRoleAccess').__test;

const today = todayIso();
const card = () => {
  let body = null;
  chequesToDeposit.get({}, { json: (b) => { body = b; return b; } });
  return body;
};
// What the finance dashboard says of one stay: the two tiles (less what the other stays of the window put in them) and its rows.
function dashboardOf(addStay) {
  const params = { period: 'custom', from: addDaysToIsoDate(today, -60), to: addDaysToIsoDate(today, 60) };
  const tiles = () => {
    const { data } = dashboard.getDashboard(params);
    return { collected: data.tiles.collected.amount, toCollect: data.tiles.toCollect.amount };
  };
  const before = tiles();
  const stay = addStay();
  return () => {
    const after = tiles();
    const rowsOf = (tile) => dashboard.getDashboardDetail(tile, params).data.groups.flatMap((g) => g.rows)
      .filter((row) => row.reservationId === stay.id).reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
    const revenue = financeModel.getSummary({ from: params.from, to: params.to }).reservations.find((r) => r.id === stay.id).totalSejour;
    return {
      stay, revenue,
      tiles: { collected: Math.round((after.collected - before.collected) * 100) / 100, toCollect: Math.round((after.toCollect - before.toCollect) * 100) / 100 },
      rows: { collected: rowsOf('collected'), toCollect: rowsOf('toCollect') },
    };
  };
}
const check = (read, expected) => {
  const seen = read();
  assert.deepEqual(seen.tiles, expected, 'tiles');
  assert.deepEqual(seen.rows, expected, 'rows');
  assert.equal(seen.tiles.collected + seen.tiles.toCollect, seen.revenue, 'the invariant: « encaissé » + « reste » is the revenue');
};

// specs/payments/cheque-planned-bank-date.md rule 24
test('rule 24 — an uncredited cheque is « à encaisser », not « encaissé », on the tiles and on their rows; a credit moves it back', () => {
  connect();
  const read = dashboardOf(() => chequeStay({ paidDate: addDaysToIsoDate(today, -10), planned: today }));
  check(read, { collected: 0, toCollect: 500 });
  assert.equal(pendingCheques.pending(db).length, 1);
  creditCheque(read().stay, 50000, `${today}T08:00:00.000Z`);
  assert.equal(pendingCheques.pending(db).length, 0);
  check(read, { collected: 500, toCollect: 0 });
});

// specs/payments/cheque-planned-bank-date.md rule 24
test('rule 24 — money refunded on a stay whose cheque waits: « encaissé » goes below zero, the whole cheque stays to collect', () => {
  connect();
  const read = dashboardOf(() => {
    const stay = chequeStay({ paidDate: addDaysToIsoDate(today, -10), planned: today });
    db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc, method) VALUES (?, ?, 100, 'transfer')").run(stay.id, today);
    return stay;
  });
  check(read, { collected: -100, toCollect: 500 });
});

// specs/payments/cheque-planned-bank-date.md rule 24
test('rule 24 — a stay worth less than the cheque it holds: tiles and rows still agree', () => {
  connect();
  const read = dashboardOf(() => {
    const stay = chequeStay({ paidDate: addDaysToIsoDate(today, -10), planned: today });
    db.prepare('UPDATE reservations SET finalPrice = 400, balanceAmount = 400 WHERE id = ?').run(stay.id);
    return stay;
  });
  check(read, { collected: 0, toCollect: 400 });
});

// specs/payments/cheque-planned-bank-date.md rule 25
test('rule 25 — listed from the planned date on, gone once reconciled', () => {
  connect();
  const { count: baseline, totalCents: waiting } = card();
  const later = chequeStay({ paidDate: today, planned: addDaysToIsoDate(today, 30) });
  assert.equal(card().count, baseline, 'not before its planned date');
  const due = chequeStay({ paidDate: addDaysToIsoDate(today, -5), planned: today, cheque: 30000 });
  const listed = card();
  assert.equal(listed.count, baseline + 1);
  assert.equal(listed.totalCents, waiting + 30000);
  const transaction = creditCheque(due, 30000, `${today}T08:00:00.000Z`);
  assert.equal(card().count, baseline);
  uncredit(transaction);
  assert.equal(card().count, baseline + 1);
  assert.ok(later.id);
});

// specs/payments/cheque-planned-bank-date.md rules 8, 9
test('rules 8, 9 — the row says when the cheque is planned, then the day the bank credited it', () => {
  connect();
  const stay = chequeStay({ paidDate: today, planned: addDaysToIsoDate(today, 20) });
  const row = () => buildLedger({
    row: db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id),
    settlements: pendingCheques.withBankDays(db, settlements.listFor(stay.id)),
    today,
  }).rows.find((r) => r.key === 'balance');
  assert.match(row().stateLabel, /^Chèque reçu le .+ · encaissement prévu le /);
  const transaction = creditCheque(stay, 50000, `${today}T08:00:00.000Z`);
  assert.match(row().stateLabel, /^Chèque reçu le .+ · encaissé le /);
  uncredit(transaction);
  assert.match(row().stateLabel, /encaissement prévu le /);
});

// specs/payments/cheque-planned-bank-date.md rule 21
test('rule 21 — the pending list names the amount, the received and planned days and where each line opens', () => {
  connect();
  const planned = addDaysToIsoDate(today, 40);
  const stay = chequeStay({ paidDate: today, planned, cheque: 12300 });
  const item = pendingCheques.pending(db).find((c) => c.reservationId === stay.id);
  assert.deepEqual(
    [item.amountCents, item.receivedDate, item.plannedBankDate, item.opens],
    [12300, today, planned, `/reservations/${stay.id}`],
  );
});

// specs/payments/cheque-planned-bank-date.md rule 25, §4.3
test('rule 25 — GET /api/dashboard/cheques-to-deposit answers the due cheques, to the administrator only', () => {
  connect();
  const layer = router.stack.find((l) => l.route && l.route.path === '/cheques-to-deposit' && l.route.methods.get);
  let body = null;
  chequeStay({ paidDate: addDaysToIsoDate(today, -3), planned: today, cheque: 4200 });
  layer.route.stack[0].handle({}, { json: (b) => { body = b; return b; } });
  assert.equal(body.count, body.items.length);
  assert.equal(body.totalCents, body.items.reduce((sum, item) => sum + item.amountCents, 0));
  const item = body.items.find((i) => i.amountCents === 4200);
  assert.deepEqual(Object.keys(item).sort(), ['amountCents', 'chequeNumber', 'label', 'opens', 'plannedBankDate', 'receivedDate']);
  assert.equal(isReceptionAllowed('GET', '/dashboard/cheques-to-deposit'), false);
});
