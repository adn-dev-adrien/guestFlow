/**
 * The facts of the e-mail a visitor gets once a session ordered on the website is booked (specs/site/site-outside-resource-booking.md rule 17, specs/emails/outside-stay-email-log.md rules 17-19):
 * the day, the hours, the party, what was paid and the address, each said ready to print in the order's language. The words around them are the stored template
 * `session_booking_confirmation`, which the core renders; nothing here is a sentence. → `{ vars, flags }`.
 */

const sdk = require('../sdk');
const { amountText } = require('./sessionNotices');
const { longDate: enDate } = require('./publicTextsEn');

const FR_LONG = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const EN_WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const at = (iso) => new Date(`${iso}T12:00:00Z`);

const frDate = (iso) => String(iso).split('-').reverse().join('/');

/**
 * `resource` (its row) and `db` let the core's facts tell what is provided — the bathrobes of a resource with a per-person equipment, the towels among the order's lines (rule 3 of
 * specs/emails/session-confirmation-warm-and-calendar.md); without them nothing is provided. `termsVersion` is the version of the terms the customer accepted (the mail's CGV link).
 */
function sessionFacts({
  lang = 'fr', money = null, companyName, address, resourceName, date, start, end, people, parts, extras, dueCents, resource = null, db = null, names = null, firstName = '', termsVersion = null,
}) {
  const en = lang === 'en';
  const core = sdk.coreModule('sessionMailFacts');
  const oneAddress = core.oneLineAddress(address);
  const warm = core.sessionMailFacts({
    lang, db, names, resource, resourceName, people, date, start, end, firstName, lines: extras,
  });
  const euros = en ? money : amountText;
  const lines = [
    ...parts.map((part) => `${part.label} : ${euros(part.cents)}`),
    ...extras.map((extra) => `${extra.qty > 1 ? `${extra.qty} × ` : ''}${extra.label} : ${euros(extra.cents)}`),
    en ? `Paid online: ${euros(dueCents)}.` : `Payé en ligne : ${euros(dueCents)}.`,
  ];
  return {
    vars: {
      resourceName,
      sessionDate: en ? enDate(date) : frDate(date),
      sessionWhen: en ? `${EN_WEEKDAY.format(at(date))} ${enDate(date)}, from ${start} to ${end}` : `${FR_LONG.format(at(date))}, de ${start} à ${end}`,
      sessionRecap: lines.join('\n'),
      companyAddress: oneAddress,
      companyName,
      ...warm.vars,
      sessionPaid: core.moneyText(dueCents, en ? 'en' : 'fr'),
      cgvVersion: termsVersion,
    },
    flags: { hasCompanyAddress: Boolean(oneAddress), hasSessionPaid: Number(dueCents) > 0, ...warm.flags },
  };
}

module.exports = { sessionFacts, frDate };
