/**
 * The words of a cheque with a planned bank date on the fiche (specs/payments/cheque-planned-bank-date.md rules 8-9). Pure.
 * `tender` = `{ plannedBankDate, bankedOn }` (`bankedOn` = the Paris day of the bank credit, null until reconciled); `day` formats a date.
 */

const chequeSentence = (tender, receivedDate, day) => `Chèque reçu le ${day(receivedDate)} · ${tender.bankedOn
  ? `encaissé le ${day(tender.bankedOn)}` : `encaissement prévu le ${day(tender.plannedBankDate)}`}`;

const isDatedCheque = (tender) => tender.method === 'cheque' && Boolean(tender.plannedBankDate);

/** The gesture « Chèque rendu » on a cancelled stay or sale (rule 31): its label and what the confirmation says. */
function chequeTakeBack(tenders) {
  const cents = tenders.filter(isDatedCheque).reduce((sum, t) => sum + Number(t.amountCents), 0);
  return {
    label: 'Chèque rendu',
    confirm: `Le chèque de ${new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(cents / 100)} est rendu au client : il ne sera plus attendu ni compté comme encaissé.`,
  };
}

module.exports = { chequeTakeBack, chequeSentence, isDatedCheque };
