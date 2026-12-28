/**
 * Default e-mail bodies of the devis and the installment notices, and the choices block they share (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */
const { BANK_TRANSFER_BLOCK } = require('./common');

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
  '{{/if}}- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}',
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
  '{{/if}}- Total stay amount (tourist tax included): {{stayTotalWithTax}}',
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

module.exports = {
  QUOTE_SCHEDULE_NEW,
  QUOTE_CHOICES_PREVIOUS,
  QUOTE_CHOICES_FR,
  QUOTE_CHOICES_EN,
  INSTALLMENT_WAYS_FR,
  INSTALLMENT_WAYS_EN,
  INSTALLMENT_UPCOMING_SUBJECT,
  INSTALLMENT_UPCOMING_SUBJECT_EN,
  INSTALLMENT_UPCOMING_BODY,
  INSTALLMENT_UPCOMING_BODY_EN,
  INSTALLMENT_OVERDUE_SUBJECT,
  INSTALLMENT_OVERDUE_SUBJECT_EN,
  INSTALLMENT_OVERDUE_BODY,
  INSTALLMENT_OVERDUE_BODY_EN,
  SITE_QUOTE_SUBJECT,
  SITE_QUOTE_SUBJECT_EN,
  SITE_QUOTE_BODY,
  SITE_QUOTE_BODY_EN,
};
