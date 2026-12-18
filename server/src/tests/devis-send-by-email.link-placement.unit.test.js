// specs/devis/devis-send-by-email.md rules 6, 6a, 7, 10a — the mail is the site_quote template named « Devis »; each link sits under the choice it pays in the default quote text (FR and EN, with and
// without provider), and the boot step swaps a verbatim previous block, leaves an edited body, runs twice without change.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { DEFAULT_TEMPLATES, QUOTE_CHOICES_PREVIOUS, QUOTE_CHOICES_FR, QUOTE_CHOICES_EN } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { runQuoteChoicesLinkPlacementMigration } = require('../migrations/quoteChoicesLinkPlacementMigration');

const quote = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'site_quote');
const VARS = {
  quoteFullAmount: '1 000 €', quoteFullDueDate: '1 mars', quoteFullReference: 'REF-F', quoteInstallmentsCount: '3', quoteInstallmentsSchedule: 'SCHEDULE',
  fullPaymentLink: 'https://pay/full', depositInstallmentLink: 'https://pay/deposit', clientFirstName: 'Marie', senderName: 'Solio',
};
const lines = (lang, flags) => renderTemplate(
  { subject: lang === 'en' ? quote.subjectEn : quote.subject, body: lang === 'en' ? quote.bodyEn : quote.body },
  { vars: VARS, flags: { offersInstallments: true, ...flags } },
).body.split('\n').map((l) => l.trim()).filter(Boolean);

for (const [lang, opt1, link1, opt2, link2, tail] of [
  ['fr', 'Option 1', 'Payer la totalité en ligne', 'Option 2', 'Payer l\'acompte en ligne', 'Pour choisir le paiement en plusieurs fois'],
  ['en', 'Option 1', 'Pay in full online', 'Option 2', 'Pay the deposit online', 'To choose the instalments'],
]) {
  test(`rule 6a — ${lang}: each link under its option, with a provider`, () => {
    const out = lines(lang, { hasFullPaymentLink: true, hasDepositInstallmentLink: true });
    const at = (needle) => out.findIndex((l) => l.includes(needle));
    assert.ok(at(opt1) >= 0 && at(opt1) + 1 === at(link1), 'full link right under option 1');
    assert.ok(at(link1) < at(opt2) && at(opt2) < at(link2) && at(link2) < at(tail), 'option 2, its schedule, its link, then the sentence');
    assert.equal(out[at(opt2) + 1], 'SCHEDULE');
    assert.equal(out[at(opt2) + 2], out[at(link2)]);
  });
  test(`rule 6a — ${lang}: without a provider the link lines are absent and nothing else moves`, () => {
    const out = lines(lang, {}).join('\n');
    assert.doesNotMatch(out, /https:\/\/pay/);
    assert.ok(out.indexOf(opt1) < out.indexOf(opt2) && out.indexOf(opt2) < out.indexOf('SCHEDULE') && out.indexOf('SCHEDULE') < out.indexOf(tail));
  });
}

const seed = (body, bodyEn, name = 'Devis envoyé suite à une demande du site') => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, name TEXT, body TEXT, bodyEn TEXT)');
  db.prepare("INSERT INTO email_templates (stableKey, name, body, bodyEn) VALUES ('site_quote', ?, ?, ?)").run(name, body, bodyEn);
  return db;
};
const read = (db) => db.prepare('SELECT name, body, bodyEn FROM email_templates').get();

test('rule 6a — the boot step swaps a verbatim previous block, renames the template, and a rerun changes nothing', () => {
  const old = (body, choices, previous) => body.replace(choices, previous);
  const db = seed(old(quote.body, QUOTE_CHOICES_FR, QUOTE_CHOICES_PREVIOUS.fr), old(quote.bodyEn, QUOTE_CHOICES_EN, QUOTE_CHOICES_PREVIOUS.en));
  assert.notEqual(read(db).body, quote.body);
  assert.equal(runQuoteChoicesLinkPlacementMigration(db).updated, true);
  assert.deepEqual(read(db), { name: 'Devis', body: quote.body, bodyEn: quote.bodyEn });
  assert.equal(runQuoteChoicesLinkPlacementMigration(db).updated, false);
});

test('rule 6a — an edited body and an edited name are left alone', () => {
  const edited = `${quote.body.replace(QUOTE_CHOICES_FR, QUOTE_CHOICES_PREVIOUS.fr)}\nMon ajout`;
  const db = seed(edited, 'Mine', 'Mon devis');
  assert.equal(runQuoteChoicesLinkPlacementMigration(db).updated, true, 'the block inside an edited body is still the verbatim one');
  const after = read(db);
  assert.equal(after.name, 'Mon devis');
  assert.equal(after.bodyEn, 'Mine');
  const own = seed('Texte à moi', 'Mine', 'Mon devis');
  assert.equal(runQuoteChoicesLinkPlacementMigration(own).updated, false);
  assert.deepEqual(read(own), { name: 'Mon devis', body: 'Texte à moi', bodyEn: 'Mine' });
});

test('rules 6, 7 — the quote template is the one named « Devis », with its when line', () => {
  assert.equal(quote.name, 'Devis');
  assert.match(require('../domains/emails/utils/templateWhen').templateWhenLabel(quote), /ou depuis la fiche d'un devis/);
});

test('rule 10a — the quote template is core: no plugin owns it, so it is listed and sendable with website-booking off', () => {
  assert.deepEqual(require('../domains/emails/utils/defaultEmailTemplatesRegistry').pluginsOfTemplate('site_quote'), []);
});
