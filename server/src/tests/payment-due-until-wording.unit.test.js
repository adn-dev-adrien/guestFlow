// specs/payments/deposit-blocks-the-dates.md rules 28-29 — « jusqu'au » for a payment date and one dates sentence.
const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { datesNotHeldSentence } = require('../domains/emails/utils/datesNotHeldSentence');

const byKey = (key) => DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

test('the sentence names the deposit, the stay, or either, in both languages', () => {
  assert.equal(datesNotHeldSentence('deposit', 'fr'), 'Tant que l\'acompte n\'est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d\'autres voyageurs peuvent les réserver.');
  assert.match(datesNotHeldSentence('stay', 'fr'), /^Tant que le séjour n'est pas réglé/);
  assert.match(datesNotHeldSentence('both', 'fr'), /^Tant que le paiement intégral ou l'acompte n'est pas réglé/);
  assert.equal(datesNotHeldSentence('deposit', 'en'), 'Until the deposit is paid, your dates are not held: they remain available and other guests may book them.');
  assert.match(datesNotHeldSentence('both', 'en'), /^Until the full payment or the deposit is paid/);
});

test('no shipped payment template says « avant le » / « before » a payment date, nor the dates sentence twice', () => {
  for (const t of DEFAULT_TEMPLATES) {
    for (const [lang, text] of [['fr', t.body], ['en', t.bodyEn]]) {
      if (typeof text !== 'string') continue;
      assert.doesNotMatch(text, /avant le \{\{[a-zA-Z0-9]*(?:Due|Date)/, `${t.stableKey} ${lang}`);
      assert.doesNotMatch(text, /before \{\{[a-zA-Z0-9]*DueDate/, `${t.stableKey} ${lang}`);
      assert.doesNotMatch(text, /bloque vos dates|secures your dates|pas encore bloquées|not held yet/, `${t.stableKey} ${lang}`);
    }
  }
  const quote = byKey('site_quote');
  assert.equal(quote.body.split('{{datesNotHeldNotice}}').length - 1, 1);
  assert.equal(quote.bodyEn.split('{{datesNotHeldNotice}}').length - 1, 1);
});

// Rule 28 — a single-payment devis (no acompte) that also offers the installments names both choices, as its PDF does.
test('rule 28 — a devis without acompte offering installments says « le paiement intégral ou l\'acompte »', () => {
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  // date-literal-ok: the clock is injected, fixed dates of a pure schedule computation
  const devis = { id: 0, kind: 'devis', devisNumber: '2026-12-004', startDate: '2027-03-20', endDate: '2027-03-23', validUntil: '2026-12-20', depositAmount: 0, balanceAmount: 1240, finalPrice: 1240, platform: 'direct', adults: 2 };
  const build = (settings) => buildContext({ reservation: devis, client: { firstName: 'Pierre' }, property: { name: 'La Granja', nameArticle: 'à', depositEnabled: 0 }, settings, today: '2026-12-13' }); // date-literal-ok: injected clock
  assert.equal(build({ quoteInstallmentsEnabled: 1 }).vars.datesNotHeldNotice, datesNotHeldSentence('both', 'fr'));
  assert.equal(build({ quoteInstallmentsEnabled: 0 }).vars.datesNotHeldNotice, datesNotHeldSentence('stay', 'fr'));
});
