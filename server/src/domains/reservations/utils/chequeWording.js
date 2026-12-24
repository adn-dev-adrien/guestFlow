/**
 * The words of a cheque with a planned bank date on the fiche (specs/payments/cheque-planned-bank-date.md rules 8-9). Pure.
 * `tender` = `{ plannedBankDate, bankedOn }` (`bankedOn` = the Paris day of the bank credit, null until reconciled); `day` formats a date.
 */

const chequeSentence = (tender, receivedDate, day) => `Chèque reçu le ${day(receivedDate)} · ${tender.bankedOn
  ? `encaissé le ${day(tender.bankedOn)}` : `encaissement prévu le ${day(tender.plannedBankDate)}`}`;

const isDatedCheque = (tender) => tender.method === 'cheque' && Boolean(tender.plannedBankDate);

module.exports = { chequeSentence, isDatedCheque };
