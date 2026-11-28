/**
 * The mail a visitor gets once a session ordered on the website is booked (specs/site/site-outside-resource-booking.md rule 17): the day, the hours, the party, what was paid, the terms
 * accepted and the address. It answers the visitor's own action, so it leaves by itself. French — the visitor's language is not known. → `{ subject, text }`.
 */

const { amountText } = require('./sessionNotices');

const longDate = (iso) => new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${iso}T12:00:00Z`));

const frDate = (iso) => String(iso).split('-').reverse().join('/');

function renderSessionMail({
  companyName, address, resourceName, date, start, end, people, parts, extras, dueCents,
}) {
  const when = `${longDate(date)}, de ${start} à ${end}`;
  const recap = [
    ...parts.map((part) => `${part.label} : ${amountText(part.cents)}`),
    ...extras.map((extra) => `${extra.qty > 1 ? `${extra.qty} × ` : ''}${extra.label} : ${amountText(extra.cents)}`),
    `Payé en ligne : ${amountText(dueCents)}.`,
  ];
  const lines = [
    'Bonjour,',
    '',
    `Votre séance est réservée : ${resourceName}.`,
    `Le ${when}, pour ${people} personne${people > 1 ? 's' : ''}.`,
    ...(address ? ['', `Adresse : ${address.replace(/\s*\n\s*/g, ', ')}`] : []),
    '',
    ...recap,
    '',
    'Vous avez accepté les conditions générales de la réservation.',
    '',
    `À bientôt chez ${companyName}.`,
  ];
  return { subject: `Votre séance du ${frDate(date)} est réservée`, text: lines.join('\n') };
}

module.exports = { renderSessionMail };
