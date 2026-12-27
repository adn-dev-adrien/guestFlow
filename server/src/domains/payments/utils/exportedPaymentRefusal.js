/**
 * specs/payments/cheque-planned-bank-date.md rule 23 — the words that refuse a change the downloaded accounting files could not follow.
 * `month` = `YYYY-MM`.
 */

const monthName = (month) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${month}-15T00:00:00Z`));
const de = (month) => (/^[aeiouéè]/i.test(monthName(month)) ? `d'${monthName(month)}` : `de ${monthName(month)}`);

const refusal = (code, error) => ({ status: 409, code, error });

const becomesCheque = (month) => refusal('PAYMENT_EXPORTED', `Ce paiement est déjà dans l'export comptable ${de(month)} : il ne peut plus devenir un chèque.`);
const leavesCheque = (month) => refusal('CHEQUE_EXPORTED', `Ce chèque est déjà dans l'export comptable ${de(month)} : il ne peut plus changer de moyen de paiement.`);
const datedInExport = (month) => refusal('DATE_IN_EXPORTED_MONTH',
  `L'export comptable ${de(month)} est déjà fait : choisissez une date dans un mois pas encore exporté.`);

module.exports = { becomesCheque, leavesCheque, datedInExport };
