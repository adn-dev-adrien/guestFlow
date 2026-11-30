// specs/gift-vouchers/gift-voucher-campaigns.md rule 20 (loop R2, RR2-9) — the English voucher mail says its dates in words
// (« Valid until 15 February 2027. », « Date: 28 November 2026 »), never as a raw ISO value.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const { voucherMailFacts } = require('../mailTemplate');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');

// The letter as the customer reads it: the facts of the plugin laid in the shipped template (specs/emails/outside-stay-email-log.md rule 23).
const renderMail = (args) => {
  const facts = voucherMailFacts(args);
  return renderLikeCore({
    stableKey: 'voucher_receipt', lang: args.language, vars: facts.vars, flags: facts.flags,
  });
};
const rules = require('../voucherRules');

const voucher = {
  number: 'BC-2026-0007', amountCents: 5000, expiresOn: '2027-02-15', issuedAt: '2026-11-28T10:00:00.000Z', paymentMethod: 'card', // date-literal-ok: frozen voucher fields read by a pure renderer
  recipientName: 'Marie', senderName: 'Paul', message: null, contents: null, vatLines: [{ ratePercent: 10, vatCents: 455 }],
};

test('rules.formatEnDate says an ISO date or instant in words', () => {
  assert.equal(rules.formatEnDate('2027-02-15'), '15 February 2027'); // date-literal-ok: pure formatter input
  assert.equal(rules.formatEnDate('2027-02-05T23:30:00.000Z'), '5 February 2027'); // date-literal-ok: pure formatter input
});

test('the English mail reads the validity and the recap date in words; the French mail is unchanged', () => {
  const en = renderMail({ voucher, title: 'Nordic bath', plainCode: 'ABCDEFGHJKLM3NPC', language: 'en' });
  assert.match(en.text, /Valid until 15 February 2027\./);
  assert.match(en.text, /Date: 28 November 2026/);
  assert.doesNotMatch(en.text, /\d{4}-\d{2}-\d{2}/);
  const fr = renderMail({ voucher, title: 'Bain nordique', plainCode: 'ABCDEFGHJKLM3NPC', language: 'fr' });
  assert.match(fr.text, /Valable jusqu’au 15\/02\/2027\./);
});
