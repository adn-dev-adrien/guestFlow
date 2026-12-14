// specs/emails/outside-stay-email-log.md rules 19, 23 — « no text change at the switch »: the mails of no stay, rendered from the facts the plugins now hand over and the SHIPPED default templates,
// read byte for byte what the plugins' own renderers wrote before (the oracle is those renderers, copied verbatim); and the facts are said in the language of the mail.
// 2026-12-07 (session-confirmation-warm-and-calendar.md): the two session confirmations are warm now — their oracle left, their new defaults are pinned by `session-confirmation-warm-text.unit.test.js`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers', 'hourly-resources'])) return;

const registry = require('../../../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderOutsideMail } = require('../../../domains/emails/utils/outsideMailTemplates');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const legacy = require('./outsideMailLegacy.oracle');
const rules = require('../voucherRules');
const { voucherMailFacts, paymentLinkFacts } = require('../mailTemplate');

const template = (key) => registry.DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

const voucherOf = (extra) => ({
  number: 'BC-2026-0007', amountCents: 12000, expiresOn: '2027-11-30', issuedAt: '2026-11-28T10:00:00.000Z', paymentMethod: 'card', recipientName: 'Marie', senderName: 'Paul', message: null, contents: null, vatLines: [{ ratePercent: 20, vatCents: 2000 }, { ratePercent: 10, vatCents: 0 }], ...extra, // date-literal-ok: frozen voucher fields read by a pure renderer
});

test('rule 23 — « Bon cadeau » reads, byte for byte, what the plugin\'s renderer wrote, in both languages, paid or offered, with or without parties, message and link', () => {
  const variants = [
    voucherOf({ message: 'Joyeux anniversaire' }),
    voucherOf({ paymentMethod: rules.OFFERED_METHOD, recipientName: '', senderName: '' }),
    voucherOf({ recipientName: 'Marie', senderName: '' }),
    voucherOf({ senderName: 'Paul', recipientName: '', message: 'Bon bain' }),
  ];
  for (const language of ['fr', 'en']) {
    for (const voucher of variants) {
      for (const link of [null, 'https://exemple.test/bon?x=1']) {
        const args = {
          voucher, title: 'Bain nordique', plainCode: 'ABCDEFGHJKLM3NPC', link, language,
        };
        const old = legacy.renderMail(args);
        const facts = voucherMailFacts(args);
        const now = renderLikeCore({ stableKey: 'voucher_receipt', lang: language, vars: facts.vars, flags: facts.flags });
        assert.equal(now.lang, language);
        assert.equal(now.subject, old.subject);
        assert.equal(now.text, old.text);
        assert.equal(facts.filename, old.filename);
      }
    }
  }
});

test('rule 23 — « Lien de paiement du bon » reads, byte for byte, what the plugin\'s renderer wrote, in both languages, with or without the terms', () => {
  for (const language of ['fr', 'en']) {
    for (const termsUrl of ['', 'https://exemple.test/cgv/?v=3']) {
      const args = {
        url: 'https://pay.test/l/1', language, label: 'Bain nordique', termsUrl,
      };
      const old = legacy.renderPaymentLinkMail({ ...args });
      const facts = paymentLinkFacts(args);
      const now = renderLikeCore({ stableKey: 'voucher_payment_link', lang: language, vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

// ── rule 19 — the facts in the language of the mail ──

test('rule 19 — an English side left empty sends the French for the automatic answers; the editor says so', () => {
  const noEnglish = { ...template('voucher_receipt'), subjectEn: '', bodyEn: '' };
  const facts = voucherMailFacts({ voucher: voucherOf(), title: 'Bain', plainCode: 'ABCDEFGHJKLM3NPC', language: 'en' });
  const mail = renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'french' });
  assert.equal(mail.lang, 'fr');
  assert.match(mail.subject, /^Votre bon cadeau/);
  assert.equal(renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'refuse' }).englishMissing, true);
});

