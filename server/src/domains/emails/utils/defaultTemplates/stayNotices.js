/**
 * Default e-mail bodies of the stay notices: cancellation, dates unavailable, balance received, guest app link (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */

// specs/payments/payment-schedule-and-cancellation.md §3.7 rule 40 — sent the moment the operator confirms the
// cancellation. The retained block only renders when something was actually kept: cancelling a reservation whose
// acompte never arrived keeps nothing (rule 27). Rule 61 — it names « la somme », the cancellation's own figure: an
// acompte, the échéances of a plan, a commission withheld. Rule 63 — it gives no reason: the same notice follows a
// cancellation for non-payment and one the guest asked for.
const CANCELLATION_NOTICE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Nous avons le regret de vous informer que votre séjour {{propertyWithArticle}} est annulé.',
  '',
  'Séjour annulé :',
  '{{#if hasReservationNumber}}- N° de réservation : {{reservationNumber}}',
  '{{/if}}- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}}',
  '- Départ   : le {{endDate}}',
  '',
  '{{#if hasRetainedDeposit}}Conformément à nos conditions, la somme de {{retainedDepositAmount}} déjà versée reste acquise à titre d\'indemnité. Aucune autre somme ne vous sera réclamée.',
  '',
  '{{/if}}Vos dates sont désormais remises à la vente.',
  '',
  'Si cette annulation résulte d\'une erreur ou si vous souhaitez reprogrammer votre séjour, contactez-nous{{#if hasCompanyPhone}} : nous restons à votre disposition au {{companyPhone}}{{/if}}.',
  '',
  'Bien à vous,',
  '{{senderName}}',
].join('\n');

// specs/payments/payment-link-lifecycle.md rules 44-45 — the guest whose payment request lost its dates to another stay is told
// at once, by its one sender (utils/datesTakenNotice.js): warm and short, no link, no amount, nothing to sell.
const DATES_UNAVAILABLE_NOTICE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Les dates que nous vous avions proposées {{propertyWithArticle}}, du {{arrivalDateLabel}} au {{departureDateLabel}}, viennent d\'être réservées et ne sont plus disponibles. Le lien de paiement que vous avez reçu ne fonctionne plus, et rien ne vous a été prélevé.',
  '',
  'Nous sommes désolés de ne pas avoir pu les garder pour vous. Si d\'autres dates vous conviennent, répondez simplement à ce message.',
  '',
  'À bientôt,',
  '{{senderName}}',
].join('\n');

const DATES_UNAVAILABLE_NOTICE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'The dates we offered you at {{propertyName}}, from {{arrivalDateLabel}} to {{departureDateLabel}}, have just been booked and are no longer available. The payment link you received no longer works, and nothing has been charged.',
  '',
  'We are sorry we could not hold them for you. If other dates suit you, simply reply to this message.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// specs/payments/online-payment-notices.md rules 6-7 — the receipt of a balance paid online: nothing to pay, nothing to
// click. What the guest paid is the stay's balance; what is still due is the arrival complement, when there is one.
const BALANCE_RECEIVED_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Nous avons bien reçu le solde de votre séjour {{propertyWithArticle}} : {{balanceReceivedAmount}}. Merci !',
  '',
  'Votre séjour :',
  '{{#if hasReservationNumber}}- N° de réservation : {{reservationNumber}}',
  '{{/if}}- Logement : {{propertyName}}',
  '- Arrivée : le {{arrivalDateLabel}} à partir de {{checkInLabel}}',
  '- Départ : le {{departureDateLabel}} avant {{checkOutLabel}}',
  '{{#if complementToCollect}}- Reste à régler sur place : {{complementAmount}}',
  '{{else}}- Reste à payer : rien',
  '{{/if}}',
  'Une question d\'ici là ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const BALANCE_RECEIVED_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'We have received the balance for your stay at {{propertyWithArticle}}: {{balanceReceivedAmount}}. Thank you!',
  '',
  'Your stay:',
  '{{#if hasReservationNumber}}- Reservation no.: {{reservationNumber}}',
  '{{/if}}- Accommodation: {{propertyName}}',
  '- Arrival: {{arrivalDateLabel}} from {{checkInLabel}}',
  '- Departure: {{departureDateLabel}} before {{checkOutLabel}}',
  '{{#if complementToCollect}}- Still to pay on site: {{complementAmount}}',
  '{{else}}- Still to pay: nothing',
  '{{/if}}',
  'Any question until then? Simply reply to this email{{#if hasCompanyPhone}}, or call us on {{companyPhone}}{{/if}}.',
  '',
  'See you very soon,',
  '{{senderName}}',
].join('\n');

const CANCELLATION_NOTICE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'We are sorry to inform you that your stay at {{propertyWithArticle}} has been cancelled.',
  '',
  'Cancelled stay:',
  '{{#if hasReservationNumber}}- Reservation no.: {{reservationNumber}}',
  '{{/if}}- Property : {{propertyName}}',
  '- Arrival  : {{startDate}}',
  '- Departure: {{endDate}}',
  '',
  '{{#if hasRetainedDeposit}}In accordance with our terms, the amount of {{retainedDepositAmount}} already paid is retained as compensation. No further amount will be claimed.',
  '',
  '{{/if}}Your dates are now back on sale.',
  '',
  'If this cancellation is a mistake, or if you would like to reschedule, please contact us{{#if hasCompanyPhone}} at {{companyPhone}}{{/if}}.',
  '',
  'Kind regards,',
  '{{senderName}}',
].join('\n');

const GUEST_APP_LINK_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Pour {{appOccasion}}, voici le lien de votre application, rien que pour vous :',
  '{{appUrl}}',
  '',
  "Elle s'ouvre directement sur votre téléphone : rien à installer, aucun compte à créer. Vous y trouverez tout ce qu'il faut sur place : {{#if appHasGate}}l'ouverture du portail, {{/if}}les infos pratiques{{#if appHasShop}} et la boutique, pour commander sans vous déplacer{{/if}}.",
  '',
  'Gardez ce message sous la main, et partagez le lien avec ceux qui vous accompagnent.',
  '',
  'Profitez bien !',
].join('\n');

const GUEST_APP_LINK_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'For {{appOccasion}}, here is the link to your own app:',
  '{{appUrl}}',
  '',
  "It opens straight on your phone: nothing to install, no account to create. You'll find everything you need on site: {{#if appHasGate}}opening the gate, {{/if}}practical information{{#if appHasShop}} and the shop, to order without moving{{/if}}.",
  '',
  'Keep this message handy, and share the link with the people who are with you.',
  '',
  'Enjoy!',
].join('\n');

module.exports = {
  CANCELLATION_NOTICE_BODY,
  DATES_UNAVAILABLE_NOTICE_BODY,
  DATES_UNAVAILABLE_NOTICE_BODY_EN,
  BALANCE_RECEIVED_BODY,
  BALANCE_RECEIVED_BODY_EN,
  CANCELLATION_NOTICE_BODY_EN,
  GUEST_APP_LINK_BODY,
  GUEST_APP_LINK_BODY_EN,
};
