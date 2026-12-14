// specs/accounting/accounting-books-the-money-collected.md rule 18 — the commission of a split solde counts pro rata on EVERY reader
// of the stay's money: « Encaissé » (tile and dated rows), the Synthèse total de séjour, and the journal's client debit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb, insert, sum, THIS_YEAR } = require('./financeDashboardFixture');
const financeModel = require('../domains/finance/models/financeModel');
const { comptaCollected, remainingToPay } = require('../domains/reservations/utils/reservationSettlement');

const Y = THIS_YEAR - 1;

function split(db, { off = 0, waived = 0, due = 0, card }) {
  for (const c of ['splitOffBooksAmount', 'splitWaivedAmount', 'splitWaivedCashAmount', 'splitShortfallDue']) {
    if (!db.prepare('PRAGMA table_info(reservations)').all().some((x) => x.name === c)) db.exec(`ALTER TABLE reservations ADD COLUMN ${c} REAL DEFAULT 0`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS payment_settlements (id INTEGER PRIMARY KEY, reservationId INTEGER, targetKind TEXT, targetKey TEXT, paidDate TEXT,
      dueCents INTEGER, shortfallCents INTEGER DEFAULT 0, shortfallKind TEXT, parts TEXT);
    CREATE TABLE IF NOT EXISTS payment_tenders (id INTEGER PRIMARY KEY, settlementId INTEGER, position INTEGER, method TEXT, amountCents INTEGER, internal INTEGER, source TEXT, ref TEXT, label TEXT);`);
  return { off, waived, due, card };
}

function seedStay(db, { off = 0, waived = 0, due = 0 }) {
  const id = insert(db, {
    platform: 'Airbnb', startDate: `${Y}-07-01`, endDate: `${Y}-07-05`, balanceAmount: 654.8, balancePaid: 1, balancePaidDate: `${Y}-07-02`,
    platformCommissionAmount: 97.5,
  });
  split(db, { off, waived, due });
  const received = Math.round((654.8 - waived - due) * 100);
  const cash = Math.round(off * 100);
  db.prepare(`UPDATE reservations SET splitOffBooksAmount = ?, splitWaivedAmount = ?, splitShortfallDue = ? WHERE id = ?`).run(off, waived, due, id);
  const sid = db.prepare(`INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, shortfallCents, shortfallKind, parts)
    VALUES (?, 'bucket', 'balance', ?, 65480, ?, ?, ?)`).run(id, `${Y}-07-02`, Math.round((waived || due) * 100), waived ? 'waived' : due ? 'due' : null,
    JSON.stringify([{ kind: 'balance', key: 'balance', amountCents: 65480 }])).lastInsertRowid;
  let pos = 0;
  if (cash) db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, ?, 'cash', ?, 1)").run(sid, pos++, cash);
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, ?, 'card', ?, 0)").run(sid, pos, received - cash);
  return id;
}

const SHAPES = [
  ['caisse only', { off: 30.01 }, 531.76],
  ['caisse + card + geste', { off: 30.01, waived: 30.01 }, 501.96],
  ['reste à percevoir', { due: 30.01 }, null],
];

for (const [label, shape, expected] of SHAPES) {
  test(`rule 18 — ${label}: comptaCollected + remainingToPay === totalSejour and « Encaissé » rows tie to the tile`, () => {
    const { db, dashboard } = freshDb();
    const id = seedStay(db, shape);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    const collected = comptaCollected(row);
    assert.equal(Math.round((collected + remainingToPay(row)) * 100) / 100, financeModel.helpers.totalSejour(row));
    if (expected !== null) assert.equal(collected, expected);
    const tile = dashboard.getDashboard({ fiscalYear: Y }).data.tiles.collected.amount;
    const { rows } = dashboard.getDashboardDetail('collected', { fiscalYear: Y }).data;
    assert.equal(tile, collected);
    assert.equal(sum(rows, 'amount'), tile);
  });
}

// Third pass (commissionOf) — the Canaux figures, the commission tile and the average platform rate read the same pro rata share.
for (const [label, shape] of SHAPES) {
  test(`rule 18 — ${label}: Canaux gross = revenue + commission never exceeds the solde, and the commission is the journal's share`, () => {
    const { db, dashboard } = freshDb();
    const id = seedStay(db, shape);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    const share = require('../domains/reservations/utils/reservationSettlement').soldeCommissionOnBooks(row);
    const { data } = dashboard.getDashboardDetail('channels', { fiscalYear: Y });
    assert.equal(data.total.commission, Math.round(share * 100) / 100);
    assert.equal(data.total.gross, Math.round((financeModel.helpers.totalSejour(row) + share) * 100) / 100);
    assert.ok(data.total.gross <= 654.8 + 0.001);
    assert.equal(dashboard.getDashboard({ fiscalYear: Y }).data.tiles.channels.commission, data.total.commission);
  });
}
