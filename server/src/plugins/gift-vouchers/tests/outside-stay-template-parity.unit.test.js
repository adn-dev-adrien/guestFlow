// specs/emails/outside-stay-email-log.md rules 19, 23 — « no text change at the switch »: the five mails of no stay, rendered from the facts the plugins now hand over and the SHIPPED default templates,
// read byte for byte what the plugins' own renderers wrote before (the oracle is those renderers, copied verbatim); and the facts are said in the language of the mail.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers', 'hourly-resources'])) return;

const registry = require('../../../utils/defaultEmailTemplatesRegistry');
const { renderOutsideMail } = require('../../../utils/outsideMailTemplates');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const legacy = require('./outsideMailLegacy.oracle');
const rules = require('../voucherRules');
const { sessionFacts } = require('../../hourly-resources/sessionFacts');
const { useFacts } = require('../useFacts');
const { voucherMailFacts, paymentLinkFacts } = require('../mailTemplate');

const template = (key) => registry.DEFAULT_TEMPLATES.find((t) => t.stableKey === key);


const parts = [{ label: '19:00 – 21:00 · soirée', cents: 8000 }, { label: 'Supplément week-end', cents: 1250 }];
const extras = [{ qty: 3, label: 'Personne supplémentaire', cents: 3000 }, { qty: 1, label: 'Boisson', cents: 450 }];

test('rule 23 — « Confirmation de séance » reads, byte for byte, what the plugin\'s renderer wrote', () => {
  for (const address of ['1 chemin du Lac\n20100 Sartène', '']) {
    for (const people of [1, 3]) {
      const args = {
        companyName: 'Solio', address, resourceName: 'Bain nordique', date: '2027-03-06', start: '19:00', end: '21:00', people, parts, extras, dueCents: 13700, // date-literal-ok: a text built from the day it is given
      };
      const old = legacy.renderSessionMail({ ...args });
      const facts = sessionFacts({ lang: 'fr', ...args });
      const now = renderLikeCore({ stableKey: 'session_booking_confirmation', lang: 'fr', vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

test('rule 23 — « Confirmation Mon bain » reads, byte for byte, what the plugin\'s renderer wrote — with or without people, supplement, gifts, extras and a remainder', () => {
  const included = [{ qty: 1, label: 'Séance de 2 heures' }, { qty: 2, label: 'Serviette' }];
  const cases = [
    { people: 2, supplement: null, gifts: [], extras: [], dueCents: 0 },
    { people: null, supplement: { label: 'Supplément soirée', cents: 1500 }, gifts: [{ label: 'Boisson offerte' }, { label: 'Heure offerte' }], extras, dueCents: 4950 },
    { people: 1, supplement: null, gifts: [{ label: 'Heure offerte' }], extras: [extras[1]], dueCents: 450 },
  ];
  for (const address of ['Le Domaine, 20100', '']) {
    for (const c of cases) {
      const args = {
        companyName: 'Solio', address, title: 'Bain nordique pour deux', resourceName: 'Bain nordique', date: '2027-03-06', start: '19:00', end: '21:00', included, number: 'BC-2026-0007', ...c, // date-literal-ok: a text built from the day it is given
      };
      const old = legacy.renderUseMail({ ...args });
      const facts = useFacts({
        lang: 'fr', ...args, view: { included, supplement: c.supplement, gifts: c.gifts, extras: c.extras },
      });
      const now = renderLikeCore({ stableKey: 'voucher_use_confirmation', lang: 'fr', vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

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

test('rule 19 — the facts of a session are said in English: day, people, amounts, the English name of the resource', () => {
  const facts = sessionFacts({
    lang: 'en', money: (cents) => `€${cents / 100}`, companyName: 'Solio', address: 'Le Domaine\n20100', resourceName: 'Nordic bath', date: '2026-12-05', start: '18:00', end: '20:00', people: 2, parts: [{ label: '18:00 – 20:00 · evening', cents: 8000 }], extras: [], dueCents: 8000, // date-literal-ok: a text built from the day it is given
  });
  assert.equal(facts.vars.sessionWhen, 'Saturday 5 December 2026, from 18:00 to 20:00');
  assert.equal(facts.vars.sessionPeople, '2 people');
  assert.equal(facts.vars.sessionDate, '5 December 2026');
  assert.equal(facts.vars.sessionRecap, '18:00 – 20:00 · evening : €80\nPaid online: €80.');
  assert.equal(facts.vars.companyAddress, 'Le Domaine, 20100');
  const mail = renderLikeCore({ stableKey: 'session_booking_confirmation', lang: 'en', vars: facts.vars, flags: facts.flags });
  assert.equal(mail.subject, 'Your session on 5 December 2026 is booked');
  assert.match(mail.text, /^Hello,\n\nYour session is booked: Nordic bath\.\nOn Saturday 5 December 2026, from 18:00 to 20:00, for 2 people\.\n\nAddress: Le Domaine, 20100\n\n/);
  assert.match(mail.text, /See you soon at Solio\.$/);
});

test('rule 19 — an English side left empty sends the French for the automatic answers; the editor says so', () => {
  const noEnglish = { ...template('voucher_receipt'), subjectEn: '', bodyEn: '' };
  const facts = voucherMailFacts({ voucher: voucherOf(), title: 'Bain', plainCode: 'ABCDEFGHJKLM3NPC', language: 'en' });
  const mail = renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'french' });
  assert.equal(mail.lang, 'fr');
  assert.match(mail.subject, /^Votre bon cadeau/);
  assert.equal(renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'refuse' }).englishMissing, true);
});

