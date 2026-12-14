// specs/payments/quote-full-or-installments.md rules 12-13 — the boot migration that gives the stored money templates the bank-transfer block and the
// site quote its two choices: only a body still equal to the previous shipped copy is rewritten, each language apart; a rerun changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { DEFAULT_TEMPLATES, PRE_TRANSFER_BODIES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { runTransferBlocksMigration } = require('../migrations/migrateTransferBlocks');

function db() {
  const memory = new Database(':memory:');
  memory.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT UNIQUE, name TEXT, subject TEXT, body TEXT, subjectEn TEXT, bodyEn TEXT, updatedAt TEXT)');
  return memory;
}
const seed = (memory, key, body, bodyEn) => memory.prepare('INSERT INTO email_templates (stableKey, name, subject, body, bodyEn) VALUES (?, ?, ?, ?, ?)').run(key, key, 's', body, bodyEn);
const rowOf = (memory, key) => memory.prepare('SELECT body, bodyEn FROM email_templates WHERE stableKey = ?').get(key);
const current = (key) => DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

test('the registry\'s money templates differ from their previous copy by the transfer block, and site_quote by its two choices', () => {
  for (const [key, previous] of Object.entries(PRE_TRANSFER_BODIES)) {
    assert.notEqual(current(key).body, previous.fr, key);
    assert.match(current(key).body, /\{\{#if bankTransfer\}\}/, key);
    assert.match(current(key).bodyEn, /\{\{#if bankTransfer\}\}/, key);
  }
  assert.match(PRE_TRANSFER_BODIES.site_quote.fr, /canOfferInstallments/);
  assert.doesNotMatch(current('site_quote').body, /canOfferInstallments/);
});

test('a template still equal to the previous default gets the new copy, French and English', () => {
  const memory = db();
  for (const [key, previous] of Object.entries(PRE_TRANSFER_BODIES)) seed(memory, key, previous.fr, previous.en);
  const result = runTransferBlocksMigration(memory);
  assert.equal(result.action, 'updated');
  assert.deepEqual(result.updated.sort(), Object.keys(PRE_TRANSFER_BODIES).sort());
  for (const key of Object.keys(PRE_TRANSFER_BODIES)) assert.deepEqual({ ...rowOf(memory, key) }, { body: current(key).body, bodyEn: current(key).bodyEn }, key);
  assert.equal(runTransferBlocksMigration(memory).action, 'unchanged', 'a rerun changes nothing');
});

test('an operator\'s own text is never touched, and each side is judged apart', () => {
  const memory = db();
  const own = 'Bonjour, voici ma version à moi du mail d\'acompte.';
  seed(memory, 'deposit_request', own, PRE_TRANSFER_BODIES.deposit_request.en);
  seed(memory, 'site_quote', PRE_TRANSFER_BODIES.site_quote.fr, 'My own English quote text');
  runTransferBlocksMigration(memory);
  const deposit = rowOf(memory, 'deposit_request');
  assert.equal(deposit.body, own, 'the edited French side stays');
  assert.equal(deposit.bodyEn, current('deposit_request').bodyEn, 'the untouched English side moves');
  const quote = rowOf(memory, 'site_quote');
  assert.equal(quote.body, current('site_quote').body);
  assert.equal(quote.bodyEn, 'My own English quote text');
});

test('a schema without the templates table is skipped, not an error', () => {
  assert.equal(runTransferBlocksMigration(new Database(':memory:')).action, 'skipped-schema');
});
