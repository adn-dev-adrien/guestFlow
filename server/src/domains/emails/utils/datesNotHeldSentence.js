/**
 * The one sentence a payment mail or devis PDF says about the dates while the first payment is missing
 * (specs/payments/deposit-blocks-the-dates.md rule 28): not held, still bookable by others.
 * `what` picks what the guest has to pay: the deposit, the stay (single payment) or either (both options offered).
 */
const WHAT = Object.freeze({
  deposit: { fr: 'l\'acompte', en: 'the deposit' },
  stay: { fr: 'le séjour', en: 'the stay' },
  both: { fr: 'le paiement intégral ou l\'acompte', en: 'the full payment or the deposit' },
});

function datesNotHeldSentence(what, lang) {
  const w = (WHAT[what] || WHAT.deposit)[lang === 'en' ? 'en' : 'fr'];
  return lang === 'en'
    ? `Until ${w} is paid, your dates are not held: they remain available and other guests may book them.`
    : `Tant que ${w} n'est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d'autres voyageurs peuvent les réserver.`;
}

module.exports = { datesNotHeldSentence };
