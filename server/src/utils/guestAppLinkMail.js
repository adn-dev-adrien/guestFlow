/**
 * « Envoyer par e-mail » of the stay's « Mon séjour » QR (specs/guest-app/guest-app-link-email.md rules 1-2, 5-7): the template
 * `guest_app_link` rendered in the client's language with the stay's own link as `{{appUrl}}`, sent on the operator's click and
 * logged in `email_log` for the reservation (the fiche's « Historique des e-mails »). Never called by a cron or a queue.
 *
 *   sendStayAppLink({ database, reservationId, appUrl, deps }) → what `sendReservationTemplateEmail` answers:
 *     `{ sent: true, recipientEmail }` | `{ sent: false, reason: 'no-template' | 'no-email' | 'no-reservation' | 'ENGLISH_VERSION_MISSING' | <SMTP error> }`
 */

const { sendReservationTemplateEmail } = require('./reservationEmailSender');

const STABLE_KEY = 'guest_app_link';

function sendStayAppLink({ database, reservationId, appUrl, deps = {} }) {
  return sendReservationTemplateEmail({
    database,
    templatesModel: deps.templatesModel || require('../models/emailTemplatesModel'),
    logModel: deps.logModel || require('../models/emailLogModel'),
    settingsModel: deps.settingsModel || require('../models/settingsModel'),
    emailServiceFactory: deps.emailServiceFactory || require('./emailService').createEmailService,
    reservationId,
    stableKey: STABLE_KEY,
    extraContext: { vars: { appUrl } },
  });
}

module.exports = { STABLE_KEY, sendStayAppLink };
