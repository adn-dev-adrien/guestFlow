/**
 * Shared pieces of the default e-mail templates: the payment link validity block and the bank-transfer block (data only; the registry `../defaultEmailTemplatesRegistry.js` indexes them).
 */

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

module.exports = {
  VALID_UNTIL_SENTENCE,
  VALID_UNTIL_FLAG,
  VALID_UNTIL_BLOCK,
  BANK_TRANSFER_BLOCK,
  BANK_TRANSFER_ANCHOR,
  withBankTransfer,
};
