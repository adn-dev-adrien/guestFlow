// specs/payments/payment-link-lifecycle.md rule 59 (audit R9 database N1) — the sentence stating the link's end lives in a
// block of its own, `{{#if hasPaymentLinkValidUntil}}…{{/if}}`; the acompte reminder still reads well without a link, so it
// stays the no-provider draft, and a body that states the validity outside that block does not.

const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { draftTemplateFor } = require('../domains/payments/utils/paymentRequestDraft');

const template = (key) => DEFAULT_TEMPLATES.find((row) => row.stableKey === key);

test('rule 59: the acompte reminder still reads well without a link, so it stays the no-provider draft', () => {
  const t = template('deposit_reminder');
  assert.equal(draftTemplateFor([{ ...t, id: 7, enabled: 1 }], 'deposit', true), 7);
  const outside = { ...t, id: 8, enabled: 1, body: `${t.body}\nValable jusqu’au {{paymentLinkValidUntil}}.` };
  assert.equal(draftTemplateFor([outside], 'deposit', true), null);
});
