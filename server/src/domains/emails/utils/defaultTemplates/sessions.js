/**
 * Default e-mail bodies of the bookable sessions and gift vouchers: confirmation, cancellation, receipt, payment link and request (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */

// specs/emails/stay-confirmation-calendar-invitation.md rule 9 — the notice a visitor gets when the operator deletes a confirmed session and ticks « Prévenir le client par email ».
// It says nothing of the calendar: the cancellation of the invitation travels with it (Gmail shows the event cancelled, the others remove it).
const SESSION_CANCELLATION_SUBJECT = 'Votre {{resourceNameLower}} du {{sessionDayLabel}} est annulé';
const SESSION_CANCELLATION_SUBJECT_EN = 'Your {{resourceNameLower}} on {{sessionDayLabel}} is cancelled';
const SESSION_CANCELLATION_BODY = [
  'Bonjour{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},',
  '',
  'Votre {{resourceNameLower}} du {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}, est annulé.',
  '',
  'Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');
const SESSION_CANCELLATION_BODY_EN = [
  'Hello{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},',
  '',
  'Your {{resourceNameLower}} on {{sessionDayLabel}}, from {{sessionStartLabel}} to {{sessionEndLabel}}, is cancelled.',
  '',
  'A question? Simply reply to this email{{#if hasCompanyPhone}}, or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// specs/emails/session-confirmation-warm-and-calendar.md rules 1-6 — the two e-mails a bath visitor gets once a session is booked (paid on the site, or booked with a gift voucher),
// stored like the others. A plugin states the facts (one variable per fact, ready to print: outside-stay-email-log.md rule 18); the words are these, built on the stay's confirmation and J-2.
// Conditions are single level (never nested). The calendar invitation travels with the mail, whatever the operator wrote here (rules 8-12).
// `paidLine` — « Réglé en ligne » only when something was paid online (`hasSessionPaid`): the confirmation the operator sends for a booking made on the phone says nothing of a payment (rule 4).
const sessionConfirmationBody = ({
  en, voucher, app = true, paidLine = true,
}) => {
  const t = (fr, english) => (en ? english : fr);
  const booked = voucher ? t(' avec votre bon cadeau', ' with your gift voucher') : '';
  return [
    t('Bonjour{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},', 'Hello{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},'),
    '',
    t(
      `Merci pour votre réservation. Votre séance est réservée${booked} ({{resourceNameLower}}) : nous vous attendons le {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}.{{#if hasSessionResourceText}} {{sessionResourceText}}{{/if}}`,
      `Thank you for your booking. Your session is booked${booked} ({{resourceNameLower}}): we look forward to seeing you on {{sessionDayLabel}}, from {{sessionStartLabel}} to {{sessionEndLabel}}.{{#if hasSessionResourceText}} {{sessionResourceText}}{{/if}}`,
    ),
    '',
    t('Votre séance :', 'Your session:'),
    t('- Date : {{sessionDateLong}}', '- Date: {{sessionDateLong}}'),
    t('- Horaire : de {{sessionStartLabel}} à {{sessionEndLabel}}', '- Time: {{sessionStartLabel}} to {{sessionEndLabel}}'),
    voucher
      ? t('{{#if hasSessionPeople}}- Personnes : {{sessionPeople}}', '{{#if hasSessionPeople}}- Guests: {{sessionPeople}}')
      : t('- Personnes : {{sessionPeople}}', '- Guests: {{sessionPeople}}'),
    `${voucher ? '{{/if}}' : ''}${t('{{#if hasSessionProvided}}- Compris : {{sessionProvided}}', '{{#if hasSessionProvided}}- Included: {{sessionProvided}}')}`,
    ...(voucher
      ? [`{{/if}}${t('- Réglé par : bon cadeau n° {{voucherNumber}}', '- Paid with: gift voucher no. {{voucherNumber}}')}`, '']
      : (paidLine
        ? [`{{/if}}{{#if hasSessionPaid}}${t('- Réglé en ligne : {{sessionPaid}}', '- Paid online: {{sessionPaid}}')}\n{{/if}}`]
        : [`{{/if}}${t('- Réglé en ligne : {{sessionPaid}}', '- Paid online: {{sessionPaid}}')}`, ''])),
    t('Votre arrivée', 'Your arrival'),
    t('{{#if hasCompanyAddress}}- Adresse : {{companyAddress}}', '{{#if hasCompanyAddress}}- Address: {{companyAddress}}'),
    t('{{/if}}{{#if hasRouteUrl}}- Itinéraire : {{routeUrl}}', '{{/if}}{{#if hasRouteUrl}}- Directions: {{routeUrl}}'),
    t('{{/if}}- Arrivez une dizaine de minutes avant {{sessionStartLabel}}, le temps de vous installer.', '{{/if}}- Arrive about ten minutes before {{sessionStartLabel}}, to settle in.'),
    '',
    t("L'invitation jointe ajoute la séance à votre agenda en un clic.", 'The invitation attached adds the session to your calendar in one click.'),
    '',
    // specs/guest-app/guest-app-bath-session-access.md rule 3 — the link of « Mon bain », while the app is on for the resource (a paragraph that leaves no blank line when it is left out).
    t(
      `${app ? '{{#if hasSessionApp}}Tout ce qu\'il vous faut pour votre séance est dans une application rien que pour vous :\nOuvrir Mon bain : {{sessionAppUrl}}\n\n{{/if}}' : ''}{{#if hasCgvUrl}}Vous retrouverez à tout moment les conditions générales de votre réservation ici : {{cgvUrl}}\n\n{{/if}}Une question ou un imprévu ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.`,
      `${app ? '{{#if hasSessionApp}}Everything you need for your session is in an app just for you:\nOpen Mon bain: {{sessionAppUrl}}\n\n{{/if}}' : ''}{{#if hasCgvUrl}}You can find the terms and conditions of your booking here at any time: {{cgvUrl}}\n\n{{/if}}A question or something unexpected? Simply reply to this email{{#if hasCompanyPhone}}, or call us on {{companyPhone}}{{/if}}.`,
    ),
    '',
    t('À très bientôt,', 'See you very soon,'),
    '{{senderName}}',
  ].join('\n');
};
const SESSION_CONFIRMATION_SUBJECT = 'Votre {{resourceNameLower}} du {{sessionDayLabel}}';
const SESSION_CONFIRMATION_SUBJECT_EN = 'Your {{resourceNameLower}} on {{sessionDayLabel}}';
const SESSION_BOOKING_BODY = sessionConfirmationBody({ en: false, voucher: false });
const SESSION_BOOKING_BODY_EN = sessionConfirmationBody({ en: true, voucher: false });
const VOUCHER_USE_BODY = sessionConfirmationBody({ en: false, voucher: true });
const VOUCHER_USE_BODY_EN = sessionConfirmationBody({ en: true, voucher: true });

const VOUCHER_RECEIPT_BODY = [
  'Bonjour,',
  '',
  'Voici votre bon cadeau : {{voucherTitle}}.',
  '{{#if hasVoucherParties}}{{voucherParties}}',
  '{{/if}}{{#if hasVoucherMessage}}« {{voucherMessage}} »',
  '{{/if}}',
  'Le code du bon : {{voucherCode}}',
  'Le PDF joint s\'imprime tel quel. Si vous avez la carte du commerçant, vous pouvez aussi recopier le code dans l\'encart blanc.',
  '',
  'Le bon comprend :',
  '{{voucherIncluded}}',
  'Valable jusqu’au {{voucherValidUntil}}.',
  '{{#if hasVoucherLink}}',
  'Le bon s’ouvre aussi ici : {{voucherLink}}',
  '{{/if}}{{#if hasVoucherRecap}}',
  'Récapitulatif du paiement',
  '{{voucherRecap}}',
  '{{/if}}',
  'Belle journée.',
].join('\n');
const VOUCHER_RECEIPT_BODY_EN = [
  'Hello,',
  '',
  'Here is your gift voucher: {{voucherTitle}}.',
  '{{#if hasVoucherParties}}{{voucherParties}}',
  '{{/if}}{{#if hasVoucherMessage}}« {{voucherMessage}} »',
  '{{/if}}',
  'The voucher code : {{voucherCode}}',
  'The attached PDF prints as it is. If you have the shop’s card, you can also copy the code into its white box.',
  '',
  'The voucher includes:',
  '{{voucherIncluded}}',
  'Valid until {{voucherValidUntil}}.',
  '{{#if hasVoucherLink}}',
  'The voucher can also be opened here: {{voucherLink}}',
  '{{/if}}{{#if hasVoucherRecap}}',
  'Payment summary',
  '{{voucherRecap}}',
  '{{/if}}',
  'Kind regards.',
].join('\n');

const VOUCHER_PAYMENT_LINK_BODY = [
  'Bonjour,',
  '',
  'Voici le lien pour régler votre bon cadeau ({{voucherLabel}}) : {{paymentLink}}',
  '',
  'Le lien reste valable {{linkValidity}}. Une fois le paiement confirmé, le bon vous est envoyé à cette adresse.{{#if hasTermsLink}}',
  '',
  'Le paiement vaut acceptation de nos conditions générales de vente : {{termsLink}}{{/if}}',
  '',
  'Belle journée.',
].join('\n');
const VOUCHER_PAYMENT_LINK_BODY_EN = [
  'Hello,',
  '',
  'Here is the link to pay for your gift voucher ({{voucherLabel}}): {{paymentLink}}',
  '',
  'The link stays valid for {{linkValidity}}. Once the payment is confirmed, the voucher is sent to this address.{{#if hasTermsLink}}',
  '',
  'Paying accepts our terms of sale: {{termsLink}}{{/if}}',
  '',
  'Kind regards.',
].join('\n');

// specs/site/payment-failure-fallback.md rules 8, 14 — what a buyer reads once their request is taken in after a payment that did not go through: nothing was paid, the owner comes back within 24 h.
const VOUCHER_PAYMENT_REQUEST_BODY = [
  'Bonjour,',
  '',
  'Votre demande est bien prise en compte : {{voucherLabel}}. Aucun paiement n’a été pris.',
  '',
  'Nous revenons vers vous sous 24 h par e-mail avec un lien pour régler votre bon.',
  '',
  'Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'Belle journée.',
  '{{senderName}}',
].join('\n');
const VOUCHER_PAYMENT_REQUEST_BODY_EN = [
  'Hello,',
  '',
  'Your request has been received: {{voucherLabel}}. No payment was taken.',
  '',
  'We will get back to you by email within 24 hours with a link to pay for your voucher.',
  '',
  'A question? Simply reply to this email{{#if hasCompanyPhone}}, or call us at {{companyPhone}}{{/if}}.',
  '',
  'Kind regards,',
  '{{senderName}}',
].join('\n');
const SESSION_PAYMENT_REQUEST_BODY = [
  'Bonjour,',
  '',
  'Votre demande est bien prise en compte : {{resourceNameLower}} le {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}{{#if hasSessionPeople}}, pour {{sessionPeople}}{{/if}}.',
  '',
  'Le créneau n’est pas bloqué : nous revenons vers vous sous 24 h par e-mail pour le confirmer et le régler. Aucun paiement n’a été pris.',
  '',
  'Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');
const SESSION_PAYMENT_REQUEST_BODY_EN = [
  'Hello,',
  '',
  'Your request has been received: {{resourceNameLower}} on {{sessionDayLabel}}, from {{sessionStartLabel}} to {{sessionEndLabel}}{{#if hasSessionPeople}}, for {{sessionPeople}}{{/if}}.',
  '',
  'The slot is not held: we will get back to you by email within 24 hours to confirm it and take the payment. No payment was taken.',
  '',
  'A question? Simply reply to this email{{#if hasCompanyPhone}}, or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

module.exports = {
  SESSION_CANCELLATION_SUBJECT,
  SESSION_CANCELLATION_SUBJECT_EN,
  SESSION_CANCELLATION_BODY,
  SESSION_CANCELLATION_BODY_EN,
  sessionConfirmationBody,
  SESSION_CONFIRMATION_SUBJECT,
  SESSION_CONFIRMATION_SUBJECT_EN,
  SESSION_BOOKING_BODY,
  SESSION_BOOKING_BODY_EN,
  VOUCHER_USE_BODY,
  VOUCHER_USE_BODY_EN,
  VOUCHER_RECEIPT_BODY,
  VOUCHER_RECEIPT_BODY_EN,
  VOUCHER_PAYMENT_LINK_BODY,
  VOUCHER_PAYMENT_LINK_BODY_EN,
  VOUCHER_PAYMENT_REQUEST_BODY,
  VOUCHER_PAYMENT_REQUEST_BODY_EN,
  SESSION_PAYMENT_REQUEST_BODY,
  SESSION_PAYMENT_REQUEST_BODY_EN,
};
