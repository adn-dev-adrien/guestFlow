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

const ARRIVAL_REMINDER_7D_BODY = SEQUENCE.J7_BODY;
const ARRIVAL_REMINDER_1D_BODY = SEQUENCE.J2_BODY;
const ARRIVAL_REMINDER_7D_BODY_EN = SEQUENCE.J7_BODY_EN;
const ARRIVAL_REMINDER_1D_BODY_EN = SEQUENCE.J2_BODY_EN;
const RESERVATION_CONFIRMATION_BODY = SEQUENCE.CONFIRMATION_BODY;
const RESERVATION_CONFIRMATION_BODY_EN = SEQUENCE.CONFIRMATION_BODY_EN;

const { VALID_UNTIL_SENTENCE, VALID_UNTIL_FLAG, VALID_UNTIL_BLOCK, withBankTransfer } = require('./defaultTemplates/common');
const { DEPOSIT_REQUEST_BODY, DEPOSIT_REQUEST_BODY_EN, BALANCE_REQUEST_BODY, BALANCE_REQUEST_BODY_EN, COMPLEMENT_REQUEST_BODY, COMPLEMENT_REQUEST_BODY_EN, DEPOSIT_REMINDER_BODY, DEPOSIT_REMINDER_BODY_EN, BALANCE_REMINDER_BODY, BALANCE_REMINDER_BODY_EN, FULL_REQUEST_BODY, FULL_REQUEST_BODY_EN, INSTALLMENT_REQUEST_BODY, INSTALLMENT_REQUEST_BODY_EN } = require('./defaultTemplates/paymentRequests');
const { CANCELLATION_NOTICE_BODY, DATES_UNAVAILABLE_NOTICE_BODY, DATES_UNAVAILABLE_NOTICE_BODY_EN, BALANCE_RECEIVED_BODY, BALANCE_RECEIVED_BODY_EN, CANCELLATION_NOTICE_BODY_EN, GUEST_APP_LINK_BODY, GUEST_APP_LINK_BODY_EN } = require('./defaultTemplates/stayNotices');
const { VISIT_PAYMENT_REQUEST_BODY, VISIT_PAYMENT_REQUEST_BODY_EN, OUTSIDE_INVOICE_BODY, OUTSIDE_INVOICE_BODY_EN, STAY_INVOICE_BODY, STAY_INVOICE_BODY_EN } = require('./defaultTemplates/invoices');
const { SESSION_CANCELLATION_SUBJECT, SESSION_CANCELLATION_SUBJECT_EN, SESSION_CANCELLATION_BODY, SESSION_CANCELLATION_BODY_EN, sessionConfirmationBody, SESSION_CONFIRMATION_SUBJECT, SESSION_CONFIRMATION_SUBJECT_EN, SESSION_BOOKING_BODY, SESSION_BOOKING_BODY_EN, VOUCHER_USE_BODY, VOUCHER_USE_BODY_EN, VOUCHER_RECEIPT_BODY, VOUCHER_RECEIPT_BODY_EN, VOUCHER_PAYMENT_LINK_BODY, VOUCHER_PAYMENT_LINK_BODY_EN, VOUCHER_PAYMENT_REQUEST_BODY, VOUCHER_PAYMENT_REQUEST_BODY_EN, SESSION_PAYMENT_REQUEST_BODY, SESSION_PAYMENT_REQUEST_BODY_EN } = require('./defaultTemplates/sessions');
const { QUOTE_SCHEDULE_NEW, QUOTE_CHOICES_PREVIOUS, QUOTE_CHOICES_FR, QUOTE_CHOICES_EN, INSTALLMENT_UPCOMING_SUBJECT, INSTALLMENT_UPCOMING_SUBJECT_EN, INSTALLMENT_UPCOMING_BODY, INSTALLMENT_UPCOMING_BODY_EN, INSTALLMENT_OVERDUE_SUBJECT, INSTALLMENT_OVERDUE_SUBJECT_EN, INSTALLMENT_OVERDUE_BODY, INSTALLMENT_OVERDUE_BODY_EN, SITE_QUOTE_SUBJECT, SITE_QUOTE_SUBJECT_EN, SITE_QUOTE_BODY, SITE_QUOTE_BODY_EN } = require('./defaultTemplates/quotes');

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
