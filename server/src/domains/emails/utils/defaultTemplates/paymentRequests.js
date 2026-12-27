/**
 * Default e-mail bodies that ask the guest for money: deposit, balance, complement, full, installment requests and the deposit / balance reminders (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */
const { datesNotHeldSentence } = require('../datesNotHeldSentence');
const { VALID_UNTIL_BLOCK } = require('./common');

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
  '{{/if}}- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}',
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
  '{{/if}}- Total stay amount (tourist tax included): {{stayTotalWithTax}}',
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
  '- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}',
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
  '- Total stay amount (tourist tax included): {{stayTotalWithTax}}',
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
  '- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}',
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
  '- Total stay amount (tourist tax included): {{stayTotalWithTax}}',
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
  '- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}',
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
  '- Total stay amount (tourist tax included): {{stayTotalWithTax}}',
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

module.exports = {
  DEPOSIT_REQUEST_BODY,
  DEPOSIT_REQUEST_BODY_EN,
  BALANCE_REQUEST_BODY,
  BALANCE_REQUEST_BODY_EN,
  COMPLEMENT_REQUEST_BODY,
  COMPLEMENT_REQUEST_BODY_EN,
  DEPOSIT_REMINDER_BODY,
  DEPOSIT_REMINDER_BODY_EN,
  BALANCE_REMINDER_BODY,
  BALANCE_REMINDER_BODY_EN,
  FULL_REQUEST_BODY,
  FULL_REQUEST_BODY_EN,
  INSTALLMENT_REQUEST_BODY,
  INSTALLMENT_REQUEST_BODY_EN,
};
