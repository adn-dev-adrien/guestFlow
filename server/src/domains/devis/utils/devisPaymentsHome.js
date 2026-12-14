/**
 * The two home subjects of the devis paid by transfer or by link (specs/payments/quote-full-or-installments.md rules 18-20), every word written here:
 *
 *   confirmedCard(db)   « Devis confirmés » — one line per devis converted by a payment, the last 7 days, opening the new reservation
 *   transfersCard(db)   « Virement à rattacher à un devis » — one line per credit that names a devis and was not confirmed by itself, with its reason
 */
const { emailAmount } = require('../../emails/utils/emailMoney');
const { formatMomentLong } = require('../../../shared/dateFr');
const { confirmedWords } = require('./devisPaymentConfirmation');
const { reasonText } = require('../../pricing/utils/quoteTransferMatching');
const eventsOf = (db) => require('../models/devisPaymentEventsModel').buildModel(db);
const devisPaymentsHomeModel = require('../models/devisPaymentsHomeModel');

const CHOICE_LABELS = { full: 'Ce montant correspond au paiement intégral', installments: 'Ce montant correspond à l’acompte (3 fois)' };
const sqliteUtc = (value) => (value ? `${String(value).replace(' ', 'T')}Z` : null);

function confirmedCard(db) {
  return eventsOf(db).listConfirmed().filter((row) => row.reservationId).map((row) => {
    const { sentence } = confirmedWords({ devisNumber: row.detail.devisNumber, clientName: row.detail.clientName, choice: row.choice });
    return { devisId: row.devisId, reservationId: row.reservationId, devisNumber: row.detail.devisNumber || '', sentence, whenLabel: formatMomentLong(sqliteUtc(row.createdAt)) };
  });
}

function transfersCard(db) {
  return eventsOf(db).listTransfers().map((row) => {
    const devis = devisPaymentsHomeModel.findReservationsByIdAndKind(db, row.devisId);
    return {
      creditId: row.creditId,
      devisId: row.devisId,
      devisNumber: row.detail.devisNumber || '',
      clientName: row.detail.clientName || '',
      amountLabel: emailAmount(Number(row.amountCents || 0) / 100),
      counterparty: row.detail.counterparty || '',
      reason: reasonText(row.reason),
      choice: row.choice || null,
      choiceLabel: row.choice ? CHOICE_LABELS[row.choice] : null,
      // « Confirmer » only when the amount names a choice and nothing else blocks it.
      canConfirm: Boolean(devis) && Boolean(row.detail.confirmable) && Boolean(row.choice),
      canOpenDevis: Boolean(devis),
    };
  });
}

module.exports = { confirmedCard, transfersCard };
