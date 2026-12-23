/**
 * Default email templates registry (specs/emails/email-automation.md §3 rule 6).
 *
 * This is the **single source of truth** for every default template GuestFlow ships out
 * of the box. Each entry is a self-contained object — adding a new default email is
 * therefore one file change: append an object below, write a one-line test case
 * asserting it seeds, and you're done. No DB migration, no controller change.
 *
 * Contract for each entry:
 *   - `stableKey` — unique-across-the-registry string, snake_case. The seed uses it as
 *     the lookup key, so it MUST stay stable across boots (renaming it would re-insert
 *     a duplicate). Naming convention: `<purpose>_<offset>` (e.g. `arrival_reminder_7d`).
 *   - `name`      — operator-facing label.
 *   - `subject`   — plain text, supports `{{tokens}}`.
 *   - `body`      — plain text, supports `{{tokens}}` + single-level `{{#if}}…{{/if}}`.
 *   - `dayOffset` — integer; -7 = 7 days before startDate, +1 = day after, 0 = day J.
 *   - `sendMode`  — `'auto'` | `'manual'`. Default templates ship with `'manual'` so the
 *     operator reviews them before the first send.
 *   - `enabled`   — boolean. Ship enabled by default.
 *
 * Supported tokens + conditional flags live in `utils/emailContextBuilder.js`.
 */

// The six emails of the guest email sequence live in their own module (specs/emails/guest-email-sequence.md
// §6.1). The historical constant names stay exported: migrations and tests key on them.
const SEQUENCE = require('./guestEmailSequenceTemplates');
const { datesNotHeldSentence } = require('./datesNotHeldSentence');

const ARRIVAL_REMINDER_7D_BODY = SEQUENCE.J7_BODY;
const ARRIVAL_REMINDER_1D_BODY = SEQUENCE.J2_BODY;
const ARRIVAL_REMINDER_7D_BODY_EN = SEQUENCE.J7_BODY_EN;
const ARRIVAL_REMINDER_1D_BODY_EN = SEQUENCE.J2_BODY_EN;
const RESERVATION_CONFIRMATION_BODY = SEQUENCE.CONFIRMATION_BODY;
const RESERVATION_CONFIRMATION_BODY_EN = SEQUENCE.CONFIRMATION_BODY_EN;

// specs/payments/payment-link-lifecycle.md rule 36 — every link a guest receives is valid 36 hours: the e-mail says
// until when, on the line right after the link. Rule 59 — in a block of its own, guarded by the flag the
// sender sets with the date: a release that knows neither the token nor the flag (a rollback) drops the line
// instead of writing « valable jusqu'au . ». Never nested: the renderer is single-level, so in a template
// whose link sits inside {{#if hasPaymentLink}} the block follows that block's {{/if}}.
const VALID_UNTIL_SENTENCE = Object.freeze({
  fr: 'Ce lien est valable jusqu\'au {{paymentLinkValidUntil}}.',
  en: 'This link is valid until {{paymentLinkValidUntil}}.',
});
const VALID_UNTIL_FLAG = 'hasPaymentLinkValidUntil';
const VALID_UNTIL_BLOCK = Object.freeze({
  fr: `{{#if ${VALID_UNTIL_FLAG}}}\n${VALID_UNTIL_SENTENCE.fr}{{/if}}`,
  en: `{{#if ${VALID_UNTIL_FLAG}}}\n${VALID_UNTIL_SENTENCE.en}{{/if}}`,
});

// Deposit request — ACTION-triggered (sent by paymentsController.sendPaymentRequestEmail when the host
// clicks « Envoyer la demande d'acompte »). The payment link is injected per-send as {{paymentLink}}
// (extraContext); like the confirmation it is kept out of the manual queue + the auto cron.
const DEPOSIT_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Pour confirmer votre séjour {{propertyWithArticle}}, il vous suffit de régler l\'acompte en ligne.',
  '',
  'Récapitulatif de votre séjour :',
  '- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '{{#if hasReservedOptions}}- Option(s) : {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Équipements : {{resourcesList}}',
  '{{/if}}- Montant total du séjour : {{finalPrice}}',
  '',
  'Acompte à régler maintenant : {{depositAmount}}',
  '',
  `Payer l'acompte en ligne : {{paymentLink}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  datesNotHeldSentence('deposit', 'fr'),
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const DEPOSIT_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'To confirm your stay at {{propertyWithArticle}}, simply pay the deposit online.',
  '',
  'Summary of your stay:',
  '- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '{{#if hasReservedOptions}}- Option(s): {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Equipment: {{resourcesList}}',
  '{{/if}}- Total stay amount: {{finalPrice}}',
  '',
  'Deposit to pay now: {{depositAmount}}',
  '',
  `Pay the deposit online: {{paymentLink}}${VALID_UNTIL_BLOCK.en}`,
  '',
  datesNotHeldSentence('deposit', 'en'),
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// Balance request — sent when only the acompte was collected online (specs/site/public-online-deposit.md):
// automatically by the daily balance cron at the due date, and on demand by the host « Envoyer la
// demande de solde » action. The payment link is injected per-send as {{paymentLink}} (extraContext).
const BALANCE_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Votre acompte pour le séjour {{propertyWithArticle}} est bien reçu — merci ! Il vous reste à régler le solde.',
  '',
  'Récapitulatif de votre séjour :',
  '- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '- Montant total du séjour : {{finalPrice}}',
  '- Acompte déjà réglé : {{depositAmount}}',
  '',
  'Solde à régler : {{balanceAmount}} (jusqu\'au {{balanceDueDate}})',
  '',
  `Payer le solde en ligne : {{paymentLink}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const BALANCE_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'We have received your deposit for your stay at {{propertyWithArticle}} — thank you! The balance is now due.',
  '',
  'Summary of your stay:',
  '- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '- Total stay amount: {{finalPrice}}',
  '- Deposit already paid: {{depositAmount}}',
  '',
  'Balance to pay: {{balanceAmount}} (due by {{balanceDueDate}})',
  '',
  `Pay the balance online: {{paymentLink}}${VALID_UNTIL_BLOCK.en}`,
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

const COMPLEMENT_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Des prestations ont été ajoutées à votre séjour {{propertyWithArticle}}. Il reste à régler un complément.',
  '',
  'Récapitulatif de votre séjour :',
  '- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '',
  '{{complementNotice}}',
  '',
  `Régler le complément en ligne : {{paymentLink}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const COMPLEMENT_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Services have been added to your stay at {{propertyWithArticle}}. An extra amount is now due.',
  '',
  'Summary of your stay:',
  '- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '',
  '{{complementNotice}}',
  '',
  `Pay the extra amount online: {{paymentLink}}${VALID_UNTIL_BLOCK.en}`,
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// Deposit reminder — MANUAL, anchored on the devis validity date (validUntil). Surfaces in the manual
// pending queue for an open, deposit-unpaid devis; the host sends it by hand. Re-offers the existing
// open deposit link, injected at send time as {{paymentLink}} (emailsController.buildPreview).
// specs/payments/payment-schedule-and-cancellation.md §3.7 rule 37 — the acompte reminder used to be scheduled
// off the devis validity date; it now fires on the acompte's own due date, which is anchored on the
// BOOKING day. The copy therefore speaks of a confirmed reservation whose acompte is due, not of a
// quote about to expire.
const DEPOSIT_REMINDER_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Nous n\'avons pas encore reçu l\'acompte de votre séjour {{propertyWithArticle}}, dont l\'échéance était fixée au {{depositDueDate}}.',
  '',
  'Récapitulatif de votre séjour :',
  '{{#if hasReservationNumber}}- N° de réservation : {{reservationNumber}}',
  '{{/if}}- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '- Montant total du séjour : {{finalPrice}}',
  '',
  'Acompte à régler : {{depositAmount}}',
  '',
  `{{#if hasPaymentLink}}Régler l'acompte en ligne : {{paymentLink}}{{else}}Contactez-nous pour le règlement.{{/if}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  'Sans règlement de votre part, nous serons contraints de remettre vos dates à la vente.',
  '',
  'Si le règlement vient d\'être effectué, merci de ne pas tenir compte de ce message.',
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const DEPOSIT_REMINDER_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'We have not yet received the deposit for your stay at {{propertyWithArticle}}, which was due on {{depositDueDate}}.',
  '',
  'Summary of your stay:',
  '{{#if hasReservationNumber}}- Reservation no.: {{reservationNumber}}',
  '{{/if}}- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '- Total stay amount: {{finalPrice}}',
  '',
  'Deposit to pay: {{depositAmount}}',
  '',
  `{{#if hasPaymentLink}}Pay the deposit online: {{paymentLink}}{{else}}Contact us to arrange payment.{{/if}}${VALID_UNTIL_BLOCK.en}`,
  '',
  'Without your payment we will have to put your dates back on sale.',
  '',
  'If you have just paid, please disregard this message.',
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');


// specs/payments/payment-schedule-and-cancellation.md §3.7 rule 39 — the solde was requested at J-30 and has
// not arrived. This is the last message before the stay is cancelled: it names the exact date and
// says plainly what happens to the acompte.
const BALANCE_REMINDER_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Le solde de votre séjour {{propertyWithArticle}} devait nous parvenir le {{balanceDueDate}} et nous ne l\'avons pas encore reçu.',
  '',
  'Récapitulatif de votre séjour :',
  '{{#if hasReservationNumber}}- N° de réservation : {{reservationNumber}}',
  '{{/if}}- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '- Montant total du séjour : {{finalPrice}}',
  '',
  'Solde à régler : {{balanceAmount}}',
  '',
  '{{#if hasPaymentLink}}Régler le solde en ligne : {{paymentLink}}{{else}}Contactez-nous pour le règlement.{{/if}}',
  '',
  'Sans règlement de votre part d\'ici le {{cancelOnDate}}, votre séjour sera annulé et l\'acompte déjà versé restera acquis à titre d\'indemnité.',
  '',
  'Si le règlement vient d\'être effectué, merci de ne pas tenir compte de ce message.',
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'Bien à vous,',
  '{{senderName}}',
].join('\n');

const BALANCE_REMINDER_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'The balance for your stay at {{propertyWithArticle}} was due on {{balanceDueDate}} and we have not received it yet.',
  '',
  'Summary of your stay:',
  '{{#if hasReservationNumber}}- Reservation no.: {{reservationNumber}}',
  '{{/if}}- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '- Total stay amount: {{finalPrice}}',
  '',
  'Balance to pay: {{balanceAmount}}',
  '',
  '{{#if hasPaymentLink}}Pay the balance online: {{paymentLink}}{{else}}Contact us to arrange payment.{{/if}}',
  '',
  'Without your payment by {{cancelOnDate}}, your stay will be cancelled and the deposit already paid will be retained as compensation.',
  '',
  'If you have just paid, please disregard this message.',
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'Kind regards,',
  '{{senderName}}',
].join('\n');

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

// Full-payment request — a last-minute stay owes ONE payment, so there is no acompte to ask for
// (specs/payments/deposit-blocks-the-dates.md rules 8 + 11). `{{paymentAmount}}` is the amount the Qonto link
// actually charges, injected per-send like `{{paymentLink}}`.
const FULL_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Votre séjour {{propertyWithArticle}} approche : il se règle en une seule fois, en ligne.',
  '',
  'Récapitulatif de votre séjour :',
  '- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '{{#if hasReservedOptions}}- Option(s) : {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Équipements : {{resourcesList}}',
  '{{/if}}',
  'Montant à régler : {{paymentAmount}}',
  '',
  `Payer en ligne : {{paymentLink}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  datesNotHeldSentence('stay', 'fr'),
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const FULL_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Your stay at {{propertyWithArticle}} is coming up: it is settled in a single online payment.',
  '',
  'Summary of your stay:',
  '- Property : {{propertyName}}',
  '- Arrival  : {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '{{#if hasReservedOptions}}- Option(s): {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Equipment: {{resourcesList}}',
  '{{/if}}',
  'Amount to pay: {{paymentAmount}}',
  '',
  `Pay online: {{paymentLink}}${VALID_UNTIL_BLOCK.en}`,
  '',
  datesNotHeldSentence('stay', 'en'),
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// Installment request — one email per installment of a direct reservation's plan
// (specs/payments/direct-installments.md rules 18-21). `{{installmentSchedule}}` lists the whole plan; the link,
// created per installment at its exact amount, is injected per-send like `{{paymentLink}}`.
const INSTALLMENT_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Comme convenu, voici l\'échéance {{installmentNumber}} sur {{installmentCount}} de votre séjour {{propertyWithArticle}} : {{installmentAmount}}, à régler jusqu\'au {{installmentDueDate}}.',
  '',
  '{{installmentSchedule}}',
  '',
  `{{#if hasPaymentLink}}Payer {{installmentAmount}} en ligne : {{paymentLink}}{{else}}Contactez-nous pour le règlement.{{/if}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const INSTALLMENT_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'As agreed, here is instalment {{installmentNumber}} of {{installmentCount}} for your stay at {{propertyWithArticle}}: {{installmentAmount}}, due by {{installmentDueDate}}.',
  '',
  '{{installmentSchedule}}',
  '',
  `{{#if hasPaymentLink}}Pay {{installmentAmount}} online: {{paymentLink}}{{else}}Please contact us to arrange payment.{{/if}}${VALID_UNTIL_BLOCK.en}`,
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

const GUEST_APP_LINK_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Pour {{appOccasion}}, voici le lien de votre application, rien que pour vous :',
  '{{appUrl}}',
  '',
  "Elle s'ouvre directement sur votre téléphone : rien à installer, aucun compte à créer. Vous y trouverez tout ce qu'il faut sur place : l'ouverture du portail, les infos pratiques et la boutique, pour commander sans vous déplacer.",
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
  "It opens straight on your phone: nothing to install, no account to create. You'll find everything you need on site: opening the gate, practical information and the shop, to order without moving.",
  '',
  'Keep this message handy, and share the link with the people who are with you.',
  '',
  'Enjoy!',
].join('\n');

const VISIT_PAYMENT_REQUEST_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Voici le lien pour régler votre passage chez nous : {{paymentAmount}}.',
  '',
  `{{#if hasPaymentLink}}Payer en ligne : {{paymentLink}}{{else}}Contactez-nous pour le règlement.{{/if}}${VALID_UNTIL_BLOCK.fr}`,
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const VISIT_PAYMENT_REQUEST_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Here is the link to pay for your visit: {{paymentAmount}}.',
  '',
  `{{#if hasPaymentLink}}Pay online: {{paymentLink}}{{else}}Please contact us to arrange payment.{{/if}}${VALID_UNTIL_BLOCK.en}`,
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// The invoice of a sale paid online or at the desk, e-mailed on the operator's click with Qonto's PDF attached (specs/accounting/online-sale-invoices.md rules 26-28).
const OUTSIDE_INVOICE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Vous trouverez ci-joint la facture {{invoiceNumber}} pour {{saleLabel}}, réglée {{invoiceAmount}}.',
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À bientôt,',
  '{{senderName}}',
].join('\n');

const OUTSIDE_INVOICE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Please find attached invoice {{invoiceNumber}} for {{saleLabel}}, paid {{invoiceAmount}}.',
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

// specs/accounting/stay-invoices.md rule 13 — the invoice of a payment of a direct stay, sent by the stay-invoices plugin in the first person.
const STAY_INVOICE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Je vous envoie ci-joint la facture {{invoiceNumber}} pour {{saleLabel}} : {{invoiceAmount}} bien reçus.',
  '',
  'Pour toute question, répondez simplement à cet email{{#if hasCompanyPhone}} ou appelez-moi au {{companyPhone}}{{/if}}.',
  '',
  'À bientôt,',
  '{{senderName}}',
].join('\n');

const STAY_INVOICE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Please find attached invoice {{invoiceNumber}} for {{saleLabel}}: {{invoiceAmount}} received, thank you.',
  '',
  'For any question, simply reply to this email{{#if hasCompanyPhone}} or call me at {{companyPhone}}{{/if}}.',
  '',
  'See you soon,',
  '{{senderName}}',
].join('\n');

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

// specs/payments/quote-full-or-installments.md rules 12-13 — the other way to pay, in every mail that asks for money: the bank transfer, with the
// reference of THIS payment. Conditions are single level: the whole block (trailing blank line included) leaves with its flag.
const BANK_TRANSFER_BLOCK = Object.freeze({
  fr: '{{#if bankTransfer}}Vous pouvez aussi régler par virement :\n- IBAN : {{bankIban}}\n- BIC : {{bankBic}}\n- Libellé du virement : {{transferReference}}\n\n{{/if}}',
  en: '{{#if bankTransfer}}You can also pay by bank transfer:\n- IBAN: {{bankIban}}\n- BIC: {{bankBic}}\n- Transfer reference: {{transferReference}}\n\n{{/if}}',
});
// The last paragraph of a payment mail starts with one of these: the transfer block goes right before it.
const BANK_TRANSFER_ANCHOR = /^(Pour toute question|For any question|Une question, une demande|A question, a special request)/m;
function withBankTransfer(body, lang) {
  const block = BANK_TRANSFER_BLOCK[lang];
  const at = body.search(BANK_TRANSFER_ANCHOR);
  return at < 0 || body.includes('{{#if bankTransfer}}') ? body : `${body.slice(0, at)}${block}${body.slice(at)}`;
}

// The two choices of a devis (rules 10, 12): paiement intégral or three installments, each with its transfer reference; the two links are the
// send's (`hasFullPaymentLink`, `hasDepositInstallmentLink`). Shown only while the devis offers the installments (`offersInstallments`).
const QUOTE_SCHEDULE_NEW = Object.freeze({
  fr: [
    '- Option 2 — En {{quoteInstallmentsCount}} fois :',
    '{{quoteInstallmentsSchedule}}',
    'Pour choisir le paiement en plusieurs fois, réglez simplement l\'acompte avec son libellé, ou dites-le-nous.',
  ].join('\n'),
  en: [
    '- Option 2 — {{quoteInstallmentsCount}} instalments:',
    '{{quoteInstallmentsSchedule}}',
    'To choose the instalments, simply pay the deposit with its reference, or let us know.',
  ].join('\n'),
});

// The choices block as shipped until each link moved under its own option (specs/devis/devis-send-by-email.md rule 6a): the boot step swaps it, verbatim only, for QUOTE_CHOICES_*.
const QUOTE_CHOICES_PREVIOUS = Object.freeze({
  fr: [
    '{{#if offersInstallments}}Deux façons de régler :',
    '- Option 1 — Paiement intégral : {{quoteFullAmount}} jusqu\'au {{quoteFullDueDate}} (libellé du virement : {{quoteFullReference}})',
    QUOTE_SCHEDULE_NEW.fr,
    '{{/if}}{{#if hasFullPaymentLink}}Payer la totalité en ligne : {{fullPaymentLink}}',
    '{{/if}}{{#if hasDepositInstallmentLink}}Payer l\'acompte en ligne : {{depositInstallmentLink}}',
    '{{/if}}',
    BANK_TRANSFER_BLOCK.fr.replace(/\n\n\{\{\/if\}\}$/, '\n{{/if}}'),
  ].join('\n'),
  en: [
    '{{#if offersInstallments}}Two ways to pay:',
    '- Option 1 — Full payment: {{quoteFullAmount}} due by {{quoteFullDueDate}} (transfer reference: {{quoteFullReference}})',
    QUOTE_SCHEDULE_NEW.en,
    '{{/if}}{{#if hasFullPaymentLink}}Pay in full online: {{fullPaymentLink}}',
    '{{/if}}{{#if hasDepositInstallmentLink}}Pay the deposit online: {{depositInstallmentLink}}',
    '{{/if}}',
    BANK_TRANSFER_BLOCK.en.replace(/\n\n\{\{\/if\}\}$/, '\n{{/if}}'),
  ].join('\n'),
});

// Each link sits under the option it pays. The template engine has no nested block: consecutive single-level blocks.
const QUOTE_CHOICES_FR = [
  '{{#if offersInstallments}}Deux façons de régler :',
  '- Option 1 — Paiement intégral : {{quoteFullAmount}} jusqu\'au {{quoteFullDueDate}} (libellé du virement : {{quoteFullReference}})',
  '{{/if}}{{#if hasFullPaymentLink}}Payer la totalité en ligne : {{fullPaymentLink}}',
  '{{/if}}{{#if offersInstallments}}- Option 2 — En {{quoteInstallmentsCount}} fois :',
  '{{quoteInstallmentsSchedule}}',
  '{{/if}}{{#if hasDepositInstallmentLink}}Payer l\'acompte en ligne : {{depositInstallmentLink}}',
  '{{/if}}{{#if offersInstallments}}Pour choisir le paiement en plusieurs fois, réglez simplement l\'acompte avec son libellé, ou dites-le-nous.',
  '{{/if}}',
  BANK_TRANSFER_BLOCK.fr.replace(/\n\n\{\{\/if\}\}$/, '\n{{/if}}'),
].join('\n');
const QUOTE_CHOICES_EN = [
  '{{#if offersInstallments}}Two ways to pay:',
  '- Option 1 — Full payment: {{quoteFullAmount}} due by {{quoteFullDueDate}} (transfer reference: {{quoteFullReference}})',
  '{{/if}}{{#if hasFullPaymentLink}}Pay in full online: {{fullPaymentLink}}',
  '{{/if}}{{#if offersInstallments}}- Option 2 — {{quoteInstallmentsCount}} instalments:',
  '{{quoteInstallmentsSchedule}}',
  '{{/if}}{{#if hasDepositInstallmentLink}}Pay the deposit online: {{depositInstallmentLink}}',
  '{{/if}}{{#if offersInstallments}}To choose the instalments, simply pay the deposit with its reference, or let us know.',
  '{{/if}}',
  BANK_TRANSFER_BLOCK.en.replace(/\n\n\{\{\/if\}\}$/, '\n{{/if}}'),
].join('\n');

// specs/payments/quote-full-or-installments.md rules 24-26, 28 — the two mails of the installments: the notice 7 days before each unpaid installment (the tone of the J-7 mail)
// and the reminder 3 days after. Each carries the card link when the plugin is connected AND the transfer block with the reference of THAT installment.
const INSTALLMENT_WAYS_FR = [
  '{{#if hasPaymentLink}}- Par carte : {{paymentLink}}',
  '{{/if}}{{#if bankTransfer}}- Par virement : IBAN {{bankIban}} · BIC {{bankBic}}, libellé « {{transferReference}} »',
  '{{/if}}',
].join('\n');
const INSTALLMENT_WAYS_EN = [
  '{{#if hasPaymentLink}}- By card: {{paymentLink}}',
  '{{/if}}{{#if bankTransfer}}- By bank transfer: IBAN {{bankIban}} · BIC {{bankBic}}, reference "{{transferReference}}"',
  '{{/if}}',
].join('\n');

const INSTALLMENT_UPCOMING_SUBJECT = 'Votre prochaine échéance pour votre séjour {{propertyWithArticle}}';
const INSTALLMENT_UPCOMING_SUBJECT_EN = 'Your next instalment for your stay at {{propertyWithArticle}}';
const INSTALLMENT_UPCOMING_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Votre séjour approche à grands pas ! Comme convenu, votre {{installmentLabel}} de {{installmentAmount}} est à régler jusqu\'au {{installmentDueDate}}.',
  '',
  'Vous pouvez la régler comme vous préférez :',
  INSTALLMENT_WAYS_FR,
  'Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'Merci, et à très bientôt,',
  '{{senderName}}',
].join('\n');
const INSTALLMENT_UPCOMING_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Your stay is getting close! As agreed, your {{installmentLabel}} of {{installmentAmount}} is due by {{installmentDueDate}}.',
  '',
  'You can pay it whichever way suits you:',
  INSTALLMENT_WAYS_EN,
  'Any question? Simply reply to this email{{#if hasCompanyPhone}}, or call us on {{companyPhone}}{{/if}}.',
  '',
  'Thank you, and see you soon,',
  '{{senderName}}',
].join('\n');

const INSTALLMENT_OVERDUE_SUBJECT = 'Rappel : votre {{installmentLabel}} à régler jusqu\'au {{installmentDueDate}}';
const INSTALLMENT_OVERDUE_SUBJECT_EN = 'Reminder: your {{installmentLabel}} due by {{installmentDueDate}}';
const INSTALLMENT_OVERDUE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Sauf erreur de notre part, nous n\'avons pas encore reçu votre {{installmentLabel}} de {{installmentAmount}}, à régler jusqu\'au {{installmentDueDate}}.',
  '',
  INSTALLMENT_WAYS_FR,
  'Si votre virement est parti entre-temps, ne tenez pas compte de ce message. Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'Belle journée,',
  '{{senderName}}',
].join('\n');
const INSTALLMENT_OVERDUE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Unless we have missed it, we have not yet received your {{installmentLabel}} of {{installmentAmount}}, due by {{installmentDueDate}}.',
  '',
  INSTALLMENT_WAYS_EN,
  'If your transfer has already left, please disregard this message. Any question? Simply reply to this email{{#if hasCompanyPhone}}, or call us on {{companyPhone}}{{/if}}.',
  '',
  'Have a nice day,',
  '{{senderName}}',
].join('\n');

// Site quote — sent by the website-booking plugin 15 minutes after a visitor's request, with the devis PDF attached
// (specs/emails/site-quote-email.md rules 13-14f). The order of the paragraphs is the spec's. The link and the flags of its
// sentence (`hasDepositLink`, `hasFullLink`, `asksToReply`, `isQuoteUpdate`) come with the send; blocks are single-level, so the three
// sentences of « how to confirm » are three sequential blocks.
const SITE_QUOTE_SUBJECT = '{{#if isQuoteUpdate}}Votre devis mis à jour{{else}}Votre devis de séjour {{propertyWithArticle}}{{/if}}';
const SITE_QUOTE_SUBJECT_EN = '{{#if isQuoteUpdate}}Your updated quote{{else}}Your quote for your stay at {{propertyWithArticle}}{{/if}}';

const SITE_QUOTE_BODY = [
  'Bonjour {{clientFirstName}},',
  '',
  'Merci pour votre demande de séjour {{propertyWithArticle}}. Vous trouverez votre devis (référence {{quoteNumber}}) en pièce jointe.',
  '',
  'Récapitulatif :',
  '- Logement : {{propertyName}}',
  '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
  '- Départ   : le {{endDate}} avant {{checkOutTime}}',
  '- Voyageurs : {{partyLabel}}',
  '{{#if hasReservedOptions}}- Option(s) : {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Équipements : {{resourcesList}}',
  '{{/if}}- Montant total du séjour : {{finalPrice}}',
  '',
  'Ce devis est valable jusqu\'au {{validUntil}}.',
  '',
  '{{datesNotHeldNotice}}',
  '',
  '{{#if hasDepositLink}}Pour confirmer, réglez l\'acompte en ligne ({{paymentLinkAmount}}) : {{paymentLink}}{{/if}}'
    + '{{#if hasFullLink}}Pour confirmer, réglez votre séjour en ligne ({{paymentLinkAmount}}) : {{paymentLink}}{{/if}}'
    + '{{#if asksToReply}}Pour confirmer, répondez simplement à ce mail : nous vous envoyons le lien de paiement.{{/if}}'
    + '{{#if hasPaymentLinkValidUntil}}\nCe lien est valable jusqu\'au {{paymentLinkValidUntil}}. Passé ce délai, répondez simplement à ce mail : nous vous en envoyons un nouveau.{{/if}}',
  QUOTE_CHOICES_FR,
  'Une question, une demande particulière (heure d\'arrivée, lit bébé, repas…) ? Répondez simplement à ce mail{{#if hasCompanyPhone}} ou appelez-nous au {{companyPhone}}{{/if}}.',
  '',
  'À très bientôt,',
  '{{senderName}}',
].join('\n');

const SITE_QUOTE_BODY_EN = [
  'Hello {{clientFirstName}},',
  '',
  'Thank you for your request for a stay at {{propertyWithArticle}}. Your quote (reference {{quoteNumber}}) is attached.',
  '',
  'Summary:',
  '- Property: {{propertyName}}',
  '- Arrival: {{startDate}} from {{checkInTime}}',
  '- Departure: {{endDate}} before {{checkOutTime}}',
  '- Guests: {{partyLabel}}',
  '{{#if hasReservedOptions}}- Option(s): {{reservedOptionsList}}',
  '{{/if}}{{#if hasResources}}- Equipment: {{resourcesList}}',
  '{{/if}}- Total stay amount: {{finalPrice}}',
  '',
  'This quote is valid until {{validUntil}}.',
  '',
  '{{datesNotHeldNotice}}',
  '',
  '{{#if hasDepositLink}}To confirm, pay the deposit online ({{paymentLinkAmount}}): {{paymentLink}}{{/if}}'
    + '{{#if hasFullLink}}To confirm, pay for your stay online ({{paymentLinkAmount}}): {{paymentLink}}{{/if}}'
    + '{{#if asksToReply}}To confirm, simply reply to this email: we will send you the payment link.{{/if}}'
    + '{{#if hasPaymentLinkValidUntil}}\nThis link is valid until {{paymentLinkValidUntil}}. After that, simply reply to this email: we will send you a new one.{{/if}}',
  QUOTE_CHOICES_EN,
  'A question, a special request (arrival time, baby bed, meals…)? Simply reply to this email{{#if hasCompanyPhone}} or call us at {{companyPhone}}{{/if}}.',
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
      `Merci pour votre réservation. Votre {{resourceNameLower}} est réservé${booked} : nous vous attendons le {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}. Il ne vous restera qu'à vous glisser dans l'eau chaude.`,
      `Thank you for your booking. Your {{resourceNameLower}} is booked${booked}: we look forward to seeing you on {{sessionDayLabel}}, from {{sessionStartLabel}} to {{sessionEndLabel}}. All that will be left is to slip into the hot water.`,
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
    t(
      '- Dans votre sac : {{#if bringsTowel}}un maillot de bain et une serviette{{else}}un maillot de bain{{/if}}.{{#if providedBoth}} Peignoirs, serviettes et chaussures vous attendront sur place.{{/if}}{{#if providedRobesOnly}} Peignoirs et chaussures vous attendront sur place.{{/if}}{{#if providedTowelsOnly}} Serviettes et chaussures vous attendront sur place.{{/if}}{{#if providedNone}} Les chaussures vous attendront sur place.{{/if}}',
      '- In your bag: {{#if bringsTowel}}a swimsuit and a towel{{else}}a swimsuit{{/if}}.{{#if providedBoth}} Bathrobes, towels and shoes will be waiting for you.{{/if}}{{#if providedRobesOnly}} Bathrobes and shoes will be waiting for you.{{/if}}{{#if providedTowelsOnly}} Towels and shoes will be waiting for you.{{/if}}{{#if providedNone}} Shoes will be waiting for you.{{/if}}',
    ),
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
  'Le lien reste valable une heure. Une fois le paiement confirmé, le bon vous est envoyé à cette adresse.{{#if hasTermsLink}}',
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
  'The link stays valid for one hour. Once the payment is confirmed, the voucher is sent to this address.{{#if hasTermsLink}}',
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

const DEFAULT_TEMPLATES = Object.freeze([
  // Guest email sequence (specs/emails/guest-email-sequence.md §3.1). Scheduled by
  // utils/guestEmailSequenceRunner and sent through the ledger. They ship « manual »: each one
  // leaves on its own only once the operator switches ITS template to « auto »
  // (specs/settings/settings-rationalization.md rule 17b) — until then it waits in the pending queue.
  Object.freeze({
    stableKey: 'arrival_reminder_7d',
    name:      'Séquence — J-7 préparation',
    subject:   SEQUENCE.J7_SUBJECT,
    body:      ARRIVAL_REMINDER_7D_BODY,
    subjectEn: SEQUENCE.J7_SUBJECT_EN,
    bodyEn:    ARRIVAL_REMINDER_7D_BODY_EN,
    anchor:    'start',
    dayOffset: -7,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'arrival_reminder_1d',
    name:      'Séquence — J-2 arrivée',
    subject:   SEQUENCE.J2_SUBJECT,
    body:      ARRIVAL_REMINDER_1D_BODY,
    subjectEn: SEQUENCE.J2_SUBJECT_EN,
    bodyEn:    ARRIVAL_REMINDER_1D_BODY_EN,
    anchor:    'start',
    dayOffset: -2,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'reservation_confirmation',
    name:      'Séquence — Confirmation',
    subject:   SEQUENCE.CONFIRMATION_SUBJECT,
    body:      RESERVATION_CONFIRMATION_BODY,
    subjectEn: SEQUENCE.CONFIRMATION_SUBJECT_EN,
    bodyEn:    RESERVATION_CONFIRMATION_BODY_EN,
    anchor:    'created',  // the booking day (payment is taken at booking); also sent on payment
    dayOffset: 0,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'guest_thanks_j1',
    name:      'Séquence — J+1 merci et avis',
    subject:   SEQUENCE.J1_SUBJECT,
    body:      SEQUENCE.J1_BODY,
    subjectEn: SEQUENCE.J1_SUBJECT_EN,
    bodyEn:    SEQUENCE.J1_BODY_EN,
    anchor:    'end',
    dayOffset: 1,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'season_gift_vouchers',
    name:      'Séquence — Bons cadeau (15 novembre)',
    subject:   SEQUENCE.NOVEMBER_SUBJECT,
    body:      SEQUENCE.NOVEMBER_BODY,
    subjectEn: SEQUENCE.NOVEMBER_SUBJECT_EN,
    bodyEn:    SEQUENCE.NOVEMBER_BODY_EN,
    anchor:    'season',
    dayOffset: 0,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'season_new_year',
    name:      'Séquence — Vœux et dates (6 janvier)',
    subject:   SEQUENCE.JANUARY_SUBJECT,
    body:      SEQUENCE.JANUARY_BODY,
    subjectEn: SEQUENCE.JANUARY_SUBJECT_EN,
    bodyEn:    SEQUENCE.JANUARY_BODY_EN,
    anchor:    'season',
    dayOffset: 0,
    sendMode:  'manual',
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'deposit_request',
    name:      'Demande d\'acompte (lien de paiement)',
    subject:   'Réglez l\'acompte pour confirmer votre séjour {{propertyWithArticle}}',
    body:      withBankTransfer(DEPOSIT_REQUEST_BODY, 'fr'),
    subjectEn: 'Pay the deposit to confirm your stay at {{propertyWithArticle}}',
    bodyEn:    withBankTransfer(DEPOSIT_REQUEST_BODY_EN, 'en'),
    dayOffset: 0,          // sentinel — action-triggered (host « Envoyer la demande d'acompte »)
    sendMode:  'manual',   // sent by the host action, excluded from queue/cron (EVENT_TRIGGERED_STABLE_KEYS)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'deposit_reminder',
    name:      "Relance acompte (à l'échéance)",
    subject:   "Votre acompte {{propertyWithArticle}} n'a pas été reçu",
    body:      withBankTransfer(DEPOSIT_REMINDER_BODY, 'fr'),
    subjectEn: 'Your deposit for {{propertyWithArticle}} has not been received',
    bodyEn:    withBankTransfer(DEPOSIT_REMINDER_BODY_EN, 'en'),
    anchor:    'depositDueDate', // the acompte's own deadline, anchored on the booking day (spec §3.1)
    dayOffset: 0,                // fires ON the due date
    sendMode:  'manual',         // rule 44 — money is never chased by a cron; it lands in the queue
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'balance_reminder',
    name:      'Relance solde (avant annulation)',
    subject:   'Solde en attente pour votre séjour {{propertyWithArticle}}',
    body:      withBankTransfer(BALANCE_REMINDER_BODY, 'fr'),
    subjectEn: 'Balance pending for your stay at {{propertyWithArticle}}',
    bodyEn:    withBankTransfer(BALANCE_REMINDER_BODY_EN, 'en'),
    anchor:    'balanceDueDate',
    dayOffset: 3,                // 3 days after the solde deadline, before the 7-day cancellation one
    sendMode:  'manual',         // rule 44 — same: proposed in the queue, sent by the operator
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'cancellation_notice',
    name:      "Avis d'annulation (acompte conservé)",
    subject:   'Annulation de votre séjour {{propertyWithArticle}}',
    body:      CANCELLATION_NOTICE_BODY,
    subjectEn: 'Cancellation of your stay at {{propertyWithArticle}}',
    bodyEn:    CANCELLATION_NOTICE_BODY_EN,
    dayOffset: 0,          // sentinel — sent when the operator confirms the cancellation
    sendMode:  'manual',   // excluded from the queue/cron (EVENT_TRIGGERED_STABLE_KEYS)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'balance_request',
    name:      'Demande de solde (lien de paiement)',
    subject:   'Réglez le solde de votre séjour {{propertyWithArticle}}',
    body:      withBankTransfer(BALANCE_REQUEST_BODY, 'fr'),
    subjectEn: 'Pay the balance for your stay at {{propertyWithArticle}}',
    bodyEn:    withBankTransfer(BALANCE_REQUEST_BODY_EN, 'en'),
    dayOffset: 0,          // sentinel — event-triggered (daily balance cron at the due date + host action)
    sendMode:  'manual',   // excluded from the manual queue/auto cron (EVENT_TRIGGERED_STABLE_KEYS)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'complement_request',
    name:      'Demande de complément (lien de paiement)',
    subject:   'Complément pour votre séjour {{propertyWithArticle}}',
    body:      withBankTransfer(COMPLEMENT_REQUEST_BODY, 'fr'),
    subjectEn: 'Extra amount for your stay at {{propertyWithArticle}}',
    bodyEn:    withBankTransfer(COMPLEMENT_REQUEST_BODY_EN, 'en'),
    anchor:    'complementRequest', // never 'start': a rollback's date-driven queue would offer this row for every arriving stay
    dayOffset: 0,          // sentinel — action-triggered (host « Envoyer la demande de complément »)
    sendMode:  'manual',   // a request for money is never sent by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'full_request',
    name:      'Demande de paiement intégral (lien de paiement)',
    subject:   'Réglez votre séjour {{propertyWithArticle}} pour confirmer vos dates',
    body:      withBankTransfer(FULL_REQUEST_BODY, 'fr'),
    subjectEn: 'Pay for your stay at {{propertyWithArticle}} to confirm your dates',
    bodyEn:    withBankTransfer(FULL_REQUEST_BODY_EN, 'en'),
    dayOffset: 0,          // sentinel — action-triggered (host « Envoyer la demande de paiement »)
    sendMode:  'manual',   // rule 11 — a request for money is never sent by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'installment_request',
    name:      "Demande de règlement d'une échéance (lien de paiement)",
    subject:   'Échéance {{installmentNumber}}/{{installmentCount}} de votre séjour {{propertyWithArticle}}',
    body:      withBankTransfer(INSTALLMENT_REQUEST_BODY, 'fr'),
    subjectEn: 'Instalment {{installmentNumber}}/{{installmentCount}} for your stay at {{propertyWithArticle}}',
    bodyEn:    withBankTransfer(INSTALLMENT_REQUEST_BODY_EN, 'en'),
    anchor:    'installmentDueDate', // never 'start': v3.18.0's queue would list this row for every arriving stay after a rollback
    dayOffset: 0,          // sentinel — one queue entry per due installment (emailLogModel.listPending)
    sendMode:  'manual',   // rule 18 — a request for money is never sent by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'dates_unavailable_notice',
    name:      'Dates plus disponibles',
    subject:   'Vos dates {{propertyWithArticle}} ne sont plus disponibles',
    body:      DATES_UNAVAILABLE_NOTICE_BODY,
    subjectEn: 'Your dates at {{propertyName}} are no longer available',
    bodyEn:    DATES_UNAVAILABLE_NOTICE_BODY_EN,
    anchor:    'datesTaken', // never 'start': v3.19.0's queue would offer this row for every arriving stay after a rollback
    dayOffset: 0,          // sentinel — sent when a stay's link is withdrawn because its dates were taken
    sendMode:  'manual',   // stored Manual; its sender is the one exception of utils/autoSendPolicy (rule 44)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'visit_payment_request',
    name:      "Lien de paiement d'un passage (hors séjour)",
    subject:   'Le lien pour régler votre passage',
    body:      VISIT_PAYMENT_REQUEST_BODY,
    subjectEn: 'The link to pay for your visit',
    bodyEn:    VISIT_PAYMENT_REQUEST_BODY_EN,
    anchor:    'visit', // a sale with no reservation: no date-driven queue ever lists it (outside-booking-sas.md rule 42)
    dayOffset: 0,
    sendMode:  'manual', // a request for money is never sent by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'guest_app_link',
    name:      "Lien de l'application",
    subject:   'Le lien de votre application',
    body:      GUEST_APP_LINK_BODY,
    subjectEn: 'The link to your app',
    bodyEn:    GUEST_APP_LINK_BODY_EN,
    anchor:    'appLink', // never 'start': no date-driven queue ever lists it (specs/guest-app/guest-app-link-email.md rule 1)
    dayOffset: 0,
    sendMode:  'manual', // sent on the operator's click from a QR dialog, never by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'session_booking_confirmation',
    name:      'Confirmation de séance',
    subject:   SESSION_CONFIRMATION_SUBJECT,
    body:      SESSION_BOOKING_BODY,
    subjectEn: SESSION_CONFIRMATION_SUBJECT_EN,
    bodyEn:    SESSION_BOOKING_BODY_EN,
    anchor:    'outsideStay', // never 'start': a rollback's date-driven queue would offer this row for every arriving stay
    dayOffset: 0,             // sentinel — sent when the website session is paid and booked (EVENT_TRIGGERED_STABLE_KEYS)
    sendMode:  'auto',        // the answer to the visitor's own action, asking for nothing: a named exception of no-automatic-email-without-approval.md rule 11
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'voucher_use_confirmation',
    name:      'Confirmation Mon bain',
    subject:   SESSION_CONFIRMATION_SUBJECT,
    body:      VOUCHER_USE_BODY,
    subjectEn: SESSION_CONFIRMATION_SUBJECT_EN,
    bodyEn:    VOUCHER_USE_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent when a bath is booked with a gift voucher
    sendMode:  'auto',        // same named exception
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'session_cancellation_notice',
    name:      'Annulation de séance',
    subject:   SESSION_CANCELLATION_SUBJECT,
    body:      SESSION_CANCELLATION_BODY,
    subjectEn: SESSION_CANCELLATION_SUBJECT_EN,
    bodyEn:    SESSION_CANCELLATION_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent on the operator's choice when a confirmed session is deleted, and on « Renvoyer »
    sendMode:  'manual',      // never by itself: a cancellation leaves only when the operator ticks the box (no-automatic-email-without-approval)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'voucher_receipt',
    name:      'Bon cadeau',
    subject:   'Votre bon cadeau : {{voucherTitle}}',
    body:      VOUCHER_RECEIPT_BODY,
    subjectEn: 'Your gift voucher: {{voucherTitle}}',
    bodyEn:    VOUCHER_RECEIPT_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent when a voucher bought on the site is issued, and on the operator's « Renvoyer »
    sendMode:  'auto',        // the receipt of a purchase: a named exception of no-automatic-email-without-approval.md rule 11
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'voucher_payment_link',
    name:      'Lien de paiement du bon',
    subject:   'Votre bon cadeau : lien de paiement',
    body:      VOUCHER_PAYMENT_LINK_BODY,
    subjectEn: 'Your gift voucher: payment link',
    bodyEn:    VOUCHER_PAYMENT_LINK_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent on the operator's click
    sendMode:  'manual',      // a request for money is never sent by a cron
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'voucher_payment_request',
    name:      'Demande de règlement du bon',
    subject:   'Votre demande de bon cadeau est prise en compte',
    body:      VOUCHER_PAYMENT_REQUEST_BODY,
    subjectEn: 'Your gift voucher request has been received',
    bodyEn:    VOUCHER_PAYMENT_REQUEST_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent when a buyer whose payment failed leaves a request
    sendMode:  'auto',        // the answer to the customer's own action, asks for nothing: a named exception, like the receipt
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'session_payment_request',
    name:      'Demande de séance',
    subject:   'Votre demande de {{resourceNameLower}} est prise en compte',
    body:      SESSION_PAYMENT_REQUEST_BODY,
    subjectEn: 'Your {{resourceNameLower}} request has been received',
    bodyEn:    SESSION_PAYMENT_REQUEST_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent when a visitor whose payment failed leaves a request
    sendMode:  'auto',        // same named exception
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'outside_invoice',
    name:      'Facture',
    subject:   'Votre facture {{invoiceNumber}}',
    body:      OUTSIDE_INVOICE_BODY,
    subjectEn: 'Your invoice {{invoiceNumber}}',
    bodyEn:    OUTSIDE_INVOICE_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent on the operator's click only
    sendMode:  'manual',      // an invoice never leaves by itself (online-sale-invoices rule 26)
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'stay_invoice',
    name:      'Facture d’un paiement du séjour',
    subject:   'Votre facture {{invoiceNumber}}',
    body:      STAY_INVOICE_BODY,
    subjectEn: 'Your invoice {{invoiceNumber}}',
    bodyEn:    STAY_INVOICE_BODY_EN,
    anchor:    'outsideStay',
    dayOffset: 0,             // sentinel — sent by the stay-invoices plugin when the invoice is issued (EVENT_TRIGGERED_STABLE_KEYS)
    sendMode:  'auto',        // a receipt for money already received asks for nothing (stay-invoices rule 13); the operator can set it « Manuel »
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'balance_received',
    name:      'Solde reçu',
    subject:   'Nous avons bien reçu le solde de votre séjour {{propertyWithArticle}}',
    body:      BALANCE_RECEIVED_BODY,
    subjectEn: 'We have received the balance for your stay at {{propertyWithArticle}}',
    bodyEn:    BALANCE_RECEIVED_BODY_EN,
    anchor:    'balanceReceived', // never 'start': a rollback's date-driven queue would offer this row for every arriving stay
    dayOffset: 0,                 // sentinel — sent when an online balance is recorded (EVENT_TRIGGERED_STABLE_KEYS)
    sendMode:  'auto',            // the third named exception of no-automatic-email-without-approval.md rule 11: a receipt asks for nothing
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'site_quote',
    name:      'Devis',
    subject:   SITE_QUOTE_SUBJECT,
    body:      SITE_QUOTE_BODY,
    subjectEn: SITE_QUOTE_SUBJECT_EN,
    bodyEn:    SITE_QUOTE_BODY_EN,
    anchor:    'siteQuote', // never 'start': a rollback's date-driven queue would offer this row for every arriving stay
    dayOffset: 0,           // sentinel — sent 15 minutes after a website request (EVENT_TRIGGERED_STABLE_KEYS)
    sendMode:  'auto',      // the receipt of a request the visitor just made: a named exception of no-automatic-email-without-approval.md rule 11
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'installment_upcoming',
    name:      'Votre prochaine échéance',
    subject:   INSTALLMENT_UPCOMING_SUBJECT,
    body:      INSTALLMENT_UPCOMING_BODY,
    subjectEn: INSTALLMENT_UPCOMING_SUBJECT_EN,
    bodyEn:    INSTALLMENT_UPCOMING_BODY_EN,
    anchor:    'installmentDueDate', // never 'start': a rollback's date-driven queue would offer this row for every arriving stay
    dayOffset: -7,                   // informational — sent 7 days before each unpaid installment but the Acompte (utils/installmentNoticeRunner)
    sendMode:  'auto',               // a named exception of no-automatic-email-without-approval.md rule 11: the guest agreed to the dates and amounts
    enabled:   true,
  }),
  Object.freeze({
    stableKey: 'installment_overdue',
    name:      "Rappel d'échéance",
    subject:   INSTALLMENT_OVERDUE_SUBJECT,
    body:      INSTALLMENT_OVERDUE_BODY,
    subjectEn: INSTALLMENT_OVERDUE_SUBJECT_EN,
    bodyEn:    INSTALLMENT_OVERDUE_BODY_EN,
    anchor:    'installmentDueDate',
    dayOffset: 3,                    // informational — sent 3 days after the due date of an installment still unpaid
    sendMode:  'auto',               // a named exception of no-automatic-email-without-approval.md rule 11
    enabled:   true,
  }),
  // ───────────────────────────────────────────────────────────────────────────────
  // Add new default templates below. One object per template; follow the contract
  // documented at the top of this file. Re-uses any of the variables / flags listed in
  // `utils/emailContextBuilder.js`. Add a matching test case in
  // `tests/default-email-templates-seed.unit.test.js` so the seed coverage stays exhaustive.
  // ───────────────────────────────────────────────────────────────────────────────
]);

// Templates sent programmatically (on a payment event) or by an explicit host action — NOT by the
// date-driven manual queue (emailLogModel.listPending) nor the `auto` cron. Single source of truth so
// the model's exclusion and the senders stay in sync.
const EVENT_TRIGGERED_STABLE_KEYS = Object.freeze(['reservation_confirmation', 'deposit_request', 'balance_request', 'full_request', 'complement_request', 'installment_request', 'installment_upcoming', 'installment_overdue', 'cancellation_notice', 'dates_unavailable_notice', 'visit_payment_request', 'guest_app_link', 'balance_received', 'site_quote', 'session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice', 'voucher_receipt', 'voucher_payment_link', 'voucher_payment_request', 'session_payment_request', 'outside_invoice', 'stay_invoice']);

// Every template that asks a guest for money (specs/payments/payment-schedule-and-cancellation.md §1 amendment,
// rule 44). None of them may ever carry `sendMode: 'auto'`: a dunning email is a commercial act the
// server cannot judge — it cannot know the acompte arrived by transfer this morning or that a delay was
// agreed by phone. A request leaves on an operator click (dashboard card / reservation page); a reminder
// waits in the manual queue. A new money template joins this list, and the seed test enforces the rule.
const PAYMENT_STABLE_KEYS = Object.freeze(['deposit_request', 'deposit_reminder', 'balance_request', 'balance_reminder', 'full_request', 'complement_request', 'installment_request', 'visit_payment_request', 'voucher_payment_link']);

// specs/payments/quote-full-or-installments.md rules 24-27 — the two installment mails, sent by their own runner at the 08:00 pass (never by the date-driven pass nor the
// manual queue's SQL); named exceptions of the automatic-send policy, so NOT in PAYMENT_STABLE_KEYS.
const INSTALLMENT_NOTICE_KEYS = Object.freeze(['installment_upcoming', 'installment_overdue']);

// The templates only a plugin can send: without it, the editor does not list them. A value may name several plugins (a template two plugins send): it is listed while any is live.
const PLUGIN_OF_TEMPLATE = Object.freeze({
  outside_invoice: Object.freeze(['hourly-resources', 'gift-vouchers']),
  stay_invoice: 'stay-invoices',
  guest_app_link: Object.freeze(['guest-app', 'hourly-resources']),
  deposit_request: 'online-payment', balance_request: 'online-payment', full_request: 'online-payment', complement_request: 'online-payment', installment_request: 'online-payment', installment_upcoming: 'online-payment', installment_overdue: 'online-payment', visit_payment_request: 'online-payment',
  session_cancellation_notice: Object.freeze(['hourly-resources', 'gift-vouchers']),
  session_booking_confirmation: 'hourly-resources', voucher_use_confirmation: 'gift-vouchers', voucher_receipt: 'gift-vouchers', voucher_payment_link: 'gift-vouchers', voucher_payment_request: 'gift-vouchers', session_payment_request: 'hourly-resources',
});

/** The plugins that send a template, `[]` for a core one. */
const pluginsOfTemplate = (stableKey) => [].concat(PLUGIN_OF_TEMPLATE[stableKey] || []);

module.exports = {
  QUOTE_CHOICES_PREVIOUS,
  QUOTE_CHOICES_FR,
  QUOTE_CHOICES_EN,
  QUOTE_SCHEDULE_NEW,
  withBankTransfer,
  DEFAULT_TEMPLATES,
  sessionConfirmationBody,
  PLUGIN_OF_TEMPLATE,
  pluginsOfTemplate,
  EVENT_TRIGGERED_STABLE_KEYS,
  INSTALLMENT_NOTICE_KEYS,
  PAYMENT_STABLE_KEYS,
  VALID_UNTIL_SENTENCE,
  VALID_UNTIL_FLAG,
  VALID_UNTIL_BLOCK,
  // Exposed verbatim for tests that need the same body string the seed inserts.
  ARRIVAL_REMINDER_7D_BODY,
  ARRIVAL_REMINDER_1D_BODY,
  ARRIVAL_REMINDER_7D_BODY_EN,
  ARRIVAL_REMINDER_1D_BODY_EN,
};
