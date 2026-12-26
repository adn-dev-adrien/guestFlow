/**
 * Default e-mail bodies of the visit payment request and of the outside / stay invoices (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */
const { VALID_UNTIL_BLOCK } = require('./common');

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

module.exports = {
  VISIT_PAYMENT_REQUEST_BODY,
  VISIT_PAYMENT_REQUEST_BODY_EN,
  OUTSIDE_INVOICE_BODY,
  OUTSIDE_INVOICE_BODY_EN,
  STAY_INVOICE_BODY,
  STAY_INVOICE_BODY_EN,
};
