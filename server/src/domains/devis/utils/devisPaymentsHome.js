/**
 * The home subject of the devis paid by transfer (specs/payments/quote-full-or-installments.md rules 18-19), every word written here:
 *
 *   transfersCard(db)   « Virement à rattacher à un devis » — one line per credit that names a devis and was not confirmed by itself, with its reason
 */
const { emailAmount } = require('../../../shared/emailMoney');
const { reasonText } = require('./quoteTransferMatching');
const eventsOf = (db) => require('../models/devisPaymentEventsModel').buildModel(db);
const devisPaymentsHomeModel = require('../models/devisPaymentsHomeModel');

const CHOICE_LABELS = { full: 'Ce montant correspond au paiement intégral', installments: 'Ce montant correspond à l’acompte (paiement en plusieurs fois)' };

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

module.exports = { transfersCard };
