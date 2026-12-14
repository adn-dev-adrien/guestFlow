/**
 * « Envoyer par e-mail » of the stay's « Mon séjour » QR (specs/guest-app/guest-app-link-email.md rules 1-2, 5-7): the template
 * `guest_app_link` rendered in the client's language with the stay's own link as `{{appUrl}}` and what it is for as `{{appOccasion}}`, sent on the operator's click and
 * logged in `email_log` for the reservation (the fiche's « Historique des e-mails »). Never called by a cron or a queue.
 *
 *   sendStayAppLink({ database, reservationId, appUrl, deps }) → what `sendReservationTemplateEmail` answers:
 *     `{ sent: true, recipientEmail }` | `{ sent: false, reason: 'no-template' | 'no-email' | 'no-reservation' | 'ENGLISH_VERSION_MISSING' | <SMTP error> }`
 */

const { sendReservationTemplateEmail } = require('../../reservations/utils/reservationEmailSender');
const { normaliseLang } = require('./emailTemplateLanguage');
const { dayLabel, dateLong, clockLabel } = require('./sessionMailFacts');

const STABLE_KEY = 'guest_app_link';

const words = (label) => label.split(/\s+/);

/**
 * Rule 2bis — `{{appOccasion}}` of a stay: « votre séjour du samedi 12 au mardi 15 décembre » / « your stay from Saturday 12 to Tuesday 15 December ».
 * Two months are each named; two years carry the year on both ends.
 */
function stayOccasion(startDate, endDate, lang = 'fr') {
  const sameYear = String(startDate).slice(0, 4) === String(endDate).slice(0, 4);
  const label = sameYear ? dayLabel : dateLong;
  const to = label(endDate, lang);
  const from = label(startDate, lang);
  const sameMonth = sameYear && String(startDate).slice(5, 7) === String(endDate).slice(5, 7);
  const start = sameMonth ? words(from).slice(0, -1).join(' ') : from;
  return lang === 'en' ? `your stay from ${start} to ${to}` : `votre séjour du ${start} au ${to}`;
}

/**
 * Rule 2bis — `{{appOccasion}}` of a bath session, the hours written like the other guest mails (`clockLabel`): « votre séance du samedi 12 décembre, de 18 h à 20 h » /
 * « your session on Saturday 12 December, from 6 pm to 8 pm » (« 18 h 30 » / « 6:30 pm » off the hour).
 */
function sessionOccasion(date, start, end, lang = 'fr') {
  return lang === 'en'
    ? `your session on ${dayLabel(date, lang)}, from ${clockLabel(start, lang)} to ${clockLabel(end, lang)}`
    : `votre séance du ${dayLabel(date, lang)}, de ${clockLabel(start, lang)} à ${clockLabel(end, lang)}`;
}

function sendStayAppLink({ database, reservationId, appUrl, deps = {} }) {
  const stay = database.prepare('SELECT r.startDate, r.endDate, r.emailLanguage AS reservationLanguage, c.emailLanguage AS clientLanguage FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?').get(Number(reservationId));
  const lang = stay ? normaliseLang(stay.clientLanguage || stay.reservationLanguage) : 'fr';
  return sendReservationTemplateEmail({
    database,
    templatesModel: deps.templatesModel || require('../models/emailTemplatesModel'),
    logModel: deps.logModel || require('../models/emailLogModel'),
    settingsModel: deps.settingsModel || require('../../settings/models/settingsModel'),
    emailServiceFactory: deps.emailServiceFactory || require('./emailService').createEmailService,
    reservationId,
    stableKey: STABLE_KEY,
    extraContext: { vars: stay ? { appUrl, appOccasion: stayOccasion(stay.startDate, stay.endDate, lang) } : { appUrl } },
  });
}

module.exports = { STABLE_KEY, sendStayAppLink, stayOccasion, sessionOccasion };
