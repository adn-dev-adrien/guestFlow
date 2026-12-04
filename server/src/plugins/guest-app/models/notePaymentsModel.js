/**
 * « Régler ma note » links (specs/sas/arrival-sas-rework.md rules 31-34): the snapshot of what a card link was minted for — the arrival
 * complement and the sales lines, by key — so the paid effect settles exactly those and no more. One open row per stay at most.
 */

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const toRow = (row) => (row ? { ...row, snapshot: parse(row.snapshotJson) } : null);

function createNotePaymentsModel(db) {
  return {
    create({ reservationId, amountCents, snapshot, now }) {
      const info = db.prepare('INSERT INTO guest_note_payments (reservationId, amountCents, snapshotJson, createdAt) VALUES (?, ?, ?, ?)')
        .run(Number(reservationId), Number(amountCents), JSON.stringify(snapshot), now.toISOString());
      return toRow(db.prepare('SELECT * FROM guest_note_payments WHERE id = ?').get(Number(info.lastInsertRowid)));
    },
    findById: (id) => toRow(db.prepare('SELECT * FROM guest_note_payments WHERE id = ?').get(Number(id))),
    /** The stay's links still awaiting their payment. */
    openFor: (reservationId) => db.prepare("SELECT * FROM guest_note_payments WHERE reservationId = ? AND status = 'open' AND paymentLinkId IS NOT NULL").all(Number(reservationId)).map(toRow),
    setLink(id, linkId, url) {
      db.prepare('UPDATE guest_note_payments SET paymentLinkId = ?, paymentUrl = ? WHERE id = ?').run(Number(linkId), String(url), Number(id));
    },
    markPaid(id, paidAt) {
      db.prepare("UPDATE guest_note_payments SET status = 'paid', paidAt = ? WHERE id = ? AND status = 'open'").run(paidAt, Number(id));
    },
    markFailed(id) {
      db.prepare("UPDATE guest_note_payments SET status = 'failed' WHERE id = ? AND status = 'open'").run(Number(id));
    },
  };
}

module.exports = createNotePaymentsModel;
