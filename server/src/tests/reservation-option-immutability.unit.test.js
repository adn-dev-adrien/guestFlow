const test = require('node:test');
const assert = require('node:assert/strict');

const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, reservation, option } = require('./testDb');

// specs/reservations/reservation-option-immutability.md — an existing reservation is frozen against later
// changes to the `options` catalog. `reservation_options` snapshots the unit/total price, billed
// units, priceType and offered flag at creation; the read paths (getPricingSnapshot, the finance
// and accounting models) read those snapshot columns, never the live option price. So changing an
// option's price, archiving it, or flipping its offered/default config does NOT alter any
// already-created reservation's billed content.
//
// The ONLY accepted exception is cosmetic (rule 7, Q2 "gel données, libellé live"): the displayed
// option label joins the live `options` row, so renaming follows on existing reservations — with
// no amount change. Both facts are pinned below so the decision stays explicit.

const RES_ID = 1;
const OPT_ID = 8;

function seed() {
  const db = testDb();
  reservation(db, { id: RES_ID });
  option(db, { id: OPT_ID, title: 'Ménage', description: 'Ménage de fin de séjour', price: 50, priceType: 'per_stay' });
  // Snapshot frozen at reservation-creation time: unit 50, total 50, billed, not offered.
  insertRow(db, 'reservation_options', { reservationId: RES_ID, optionId: OPT_ID, quantity: 1, unitPrice: 50, billedUnits: 1, priceType: 'per_stay', totalPrice: 50, offered: 0 });
  return db;
}

function snapshotLine(db) {
  const model = reservationsModel.create(db);
  return model.getPricingSnapshot(RES_ID).lockedOptionLines.find((l) => Number(l.optionId) === OPT_ID);
}

test('immutability: changing an option price does NOT change an existing reservation snapshot', () => {
  const db = seed();
  const before = snapshotLine(db);
  assert.equal(before.unitPrice, 50);
  assert.equal(before.totalPrice, 50);
  assert.equal(before.priceType, 'per_stay');
  assert.equal(before.offered, 0);

  db.prepare("UPDATE options SET price = 999, priceType = 'per_night' WHERE id = ?").run(OPT_ID);

  const after = snapshotLine(db);
  assert.equal(after.unitPrice, 50, 'unit price snapshot frozen');
  assert.equal(after.totalPrice, 50, 'total price snapshot frozen');
  assert.equal(after.priceType, 'per_stay', 'priceType snapshot frozen');
});

test('immutability: archiving an option does NOT change an existing reservation snapshot', () => {
  const db = seed();
  db.prepare("UPDATE options SET archivedAt = datetime('now') WHERE id = ?").run(OPT_ID);
  const after = snapshotLine(db);
  assert.equal(after.unitPrice, 50);
  assert.equal(after.totalPrice, 50);
  assert.equal(after.offered, 0);
});

test('immutability: later config changes on the catalog row do NOT flip an existing reservation\'s offered/total', () => {
  // The offered flag + amount are per-reservation snapshots; mutating the option later (here: price
  // to 0, as an "offered/inclus" toggle would imply) must not retro-change the reservation.
  const db = seed();
  db.prepare("UPDATE options SET price = 0 WHERE id = ?").run(OPT_ID);
  const after = snapshotLine(db);
  assert.equal(after.offered, 0, 'offered snapshot frozen');
  assert.equal(after.totalPrice, 50, 'total snapshot frozen');
});

test('libellé live (accepted exception, rule 7): renaming an option follows on display, amount stays frozen', () => {
  // The displayed label joins the live `options` row (same join getByIdWithDetails uses), so a
  // rename updates the label on existing reservations. This is the explicit Q2 "gel données,
  // libellé live" choice — no amount ever moves.
  const db = seed();
  db.prepare("UPDATE options SET title = 'Ménage Premium' WHERE id = ?").run(OPT_ID);
  const label = db.prepare(`
    SELECT o.title FROM reservation_options ro JOIN options o ON ro.optionId = o.id
    WHERE ro.reservationId = ? AND ro.optionId = ?`).get(RES_ID, OPT_ID);
  assert.equal(label.title, 'Ménage Premium', 'label follows the live catalog (cosmetic)');
  assert.equal(snapshotLine(db).totalPrice, 50, 'billed amount stays frozen');
});
