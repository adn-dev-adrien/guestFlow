/**
 * The number a stay's bank-transfer references carry (specs/payments/quote-full-or-installments.md rule 14): the number of the devis it was
 * converted from — the guest already holds it — and the reservation number otherwise. The one DB read next to the pure `transferReference`.
 */
const { referenceNumberOf, buildReference } = require('../../payments/utils/transferReference');
const stayTransferReferenceModel = require('../models/stayTransferReferenceModel');

function convertedFromDevisNumber(db, reservationId) {
  if (!(Number(reservationId) > 0)) return '';
  try {
    const row = stayTransferReferenceModel.findReservationsByKindAndConvertedReservationId(db, Number(reservationId));
    return row && row.devisNumber ? String(row.devisNumber).trim() : '';
  } catch { return ''; }
}

/** `row` is a reservation or a devis row. */
function referenceNumberOfStay(db, row) {
  if (!row) return '';
  if (row.kind === 'devis') return referenceNumberOf({ devisNumber: row.devisNumber });
  return referenceNumberOf({ devisNumber: convertedFromDevisNumber(db, row.id), reservationNumber: row.reservationNumber });
}

/** « 2026-12-004 ECH2 » for a stay, '' when it has no number yet. */
function stayReference(db, row, suffix) {
  return buildReference(referenceNumberOfStay(db, row), suffix);
}

module.exports = { referenceNumberOfStay, stayReference };
