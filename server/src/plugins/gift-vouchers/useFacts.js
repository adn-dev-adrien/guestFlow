/**
 * The facts of the e-mail a recipient gets when the bath is booked on « Mon bain » (specs/gift-vouchers/gift-voucher-campaigns.md rule 31, specs/emails/outside-stay-email-log.md rules 17-19): the day, the hours,
 * the address, what is included and what was paid, each said ready to print in the use's language. The words around them are the stored template `voucher_use_confirmation`, which the core renders;
 * nothing here is a sentence of the letter, only the lines of the recap. → `{ vars, flags }`.
 */

const sdk = require('../sdk');
const rules = require('./voucherRules');

const FR_LONG = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const EN_WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const at = (iso) => new Date(`${iso}T12:00:00Z`);

const GIFT_DRINK = 'Boisson offerte';
const GIFT_HOUR = 'Heure offerte';

/**
 * `view` is the recap stored with the use, in French (its gifts are told by their French label); `shown` is the same view said in the use's language (`localize`). `money(cents)` writes an
 * amount in English; French amounts keep the voucher's own format.
 */
function useFacts({
  lang = 'fr', money = null, companyName, address, title, resourceName, date, start, end, people, view, shown = view, dueCents, number, resource = null, db = null, names = null, firstName = '', termsVersion = null,
}) {
  const en = lang === 'en';
  const core = sdk.coreModule('sessionMailFacts');
  // Rules 3 and 5 of specs/emails/session-confirmation-warm-and-calendar.md — what the voucher includes and what the recipient added are « compris »; the offered drink too.
  const oneAddress = core.oneLineAddress(address);
  const warm = core.sessionMailFacts({
    lang,
    db,
    names,
    resource,
    resourceName,
    people,
    date,
    start,
    end,
    firstName,
    drink: (view.gifts || []).some((g) => g.label === GIFT_DRINK),
    lines: [...(shown.included || []), ...(shown.extras || [])],
  });
  const euros = en ? money : rules.formatEuros;
  const supplement = shown.supplement || null;
  const gifts = view.gifts || [];
  const lines = [
    ...(supplement ? [`${supplement.label} : ${euros(supplement.cents)}`] : []),
    ...(gifts.some((g) => g.label === GIFT_DRINK) ? [en ? 'A drink will be offered to you on site.' : 'Une boisson vous sera offerte sur place.'] : []),
    ...(gifts.some((g) => g.label === GIFT_HOUR) ? [en ? 'An extra hour is offered to you.' : 'Une heure supplémentaire vous est offerte.'] : []),
    ...shown.extras.map((extra) => `${extra.qty > 1 ? `${extra.qty} × ` : ''}${extra.label} : ${euros(extra.cents)}`),
    dueCents > 0 ? (en ? `Paid online: ${euros(dueCents)}.` : `Payé en ligne : ${euros(dueCents)}.`) : (en ? 'Nothing else to pay.' : 'Rien d’autre à payer.'),
  ];
  return {
    vars: {
      resourceName,
      voucherTitle: title,
      voucherNumber: number,
      sessionDate: en ? rules.formatEnDate(date) : rules.formatFrDate(date),
      sessionWhen: en ? `${EN_WEEKDAY.format(at(date))} ${rules.formatEnDate(date)}, from ${start} to ${end}` : `${FR_LONG.format(at(date))}, de ${start} à ${end}`,
      sessionPeople: people ? (en ? `${people} ${people > 1 ? 'people' : 'person'}` : `${people} personne${people > 1 ? 's' : ''}`) : '',
      sessionIncluded: shown.included.map((line) => `- ${line.qty > 1 ? `${line.qty} × ${line.label}` : line.label}`).join('\n'),
      sessionRecap: lines.join('\n'),
      companyAddress: oneAddress,
      companyName,
      ...warm.vars,
      cgvVersion: termsVersion,
    },
    flags: { hasCompanyAddress: Boolean(oneAddress), hasSessionPeople: Boolean(people), ...warm.flags },
  };
}

module.exports = { useFacts };
