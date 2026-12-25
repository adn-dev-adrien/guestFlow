/**
 * The words of a cheque with a planned bank date on the fiche (specs/payments/cheque-planned-bank-date.md rules 8-9, 31). Pure.
 * `tender` = `{ plannedBankDate, chequeNumber?, bankedOn }` (`bankedOn` = the Paris day of the bank credit, null until reconciled); `day` formats a date.
 */

const { frenchEuros } = require('../../../shared/money');

const chequeSentence = (tender, receivedDate, day) => `Chèque${tender.chequeNumber ? ` n° ${tender.chequeNumber}` : ''} reçu le ${day(receivedDate)} · ${tender.bankedOn
  ? `encaissé le ${day(tender.bankedOn)}` : `encaissement prévu le ${day(tender.plannedBankDate)}`}`;

const isDatedCheque = (tender) => tender.method === 'cheque' && Boolean(tender.plannedBankDate);

/** What the cancellation of a stay says of its cheques not cashed yet, `cents` in all (rule 31). */
// A collected installment has no « Annuler »: the notice then only says the cheque is still to be cashed.
const uncashedChequeNotice = (cheques) => {
  const total = `Chèque pas encore encaissé : ${frenchEuros(cheques.reduce((sum, c) => sum + c.amountCents, 0) / 100)}.`;
  return cheques.every((c) => c.installment) ? total : `${total} S’il est rendu au client, annulez d’abord ce paiement sur la fiche.`;
};

module.exports = { chequeSentence, isDatedCheque, uncashedChequeNotice };
