require('./isolatedDb');
// specs/emails/site-quote-email.md rule 12 (loop r3, RL3-8) — the mail is written in the language of the request, as the PDF it
// carries (the devis's `pdfLanguage`), whatever the client's stored language; nothing is stored back on the client.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

test('RL3-8: client fr, devis pdfLanguage en → English subject, body and Quote-….pdf, auto and manual', async () => {
  f.resetPending();
  f.setMode('auto');
  const { id } = f.siteDevis('lg-auto', { lang: 'en', clientLang: 'fr' });
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  const mail = sent[0];
  assert.match(mail.subject, /^Your quote for your stay at/);
  assert.match(mail.text, /^Hello /);
  assert.match(mail.attachments[0].filename, /^Quote-/);
  assert.equal(f.db.prepare('SELECT emailLanguage FROM clients WHERE id = ?').get(f.devisRow(id).clientId).emailLanguage, 'fr', 'the client keeps its language');

  f.setMode('manual');
  const manual = f.siteDevis('lg-manual', { lang: 'en', clientLang: 'fr' });
  const { controller, mails } = f.manualController(deps);
  const preview = f.res();
  controller.preview({ query: { reservationId: String(manual.id), templateId: String(f.templateId()) } }, preview);
  assert.equal(preview.body.lang, 'en');
  assert.match(preview.body.subject, /^Your quote/);
  assert.deepEqual(preview.body.attachments, [`Quote-${f.devisRow(manual.id).devisNumber}.pdf`]);
  const out = f.res();
  await f.withProvider(null, () => controller.send({ body: { reservationId: manual.id, templateId: f.templateId() }, query: {} }, out));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.match(mails[0].subject, /^Your quote/);
  assert.match(mails[0].text, /^Hello /);
});

test('RL3-8: client en, devis pdfLanguage fr → French', async () => {
  f.resetPending();
  f.setMode('auto');
  f.siteDevis('lg-fr', { lang: 'fr', clientLang: 'en' });
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  assert.match(sent[0].subject, /^Votre devis de séjour/);
});
