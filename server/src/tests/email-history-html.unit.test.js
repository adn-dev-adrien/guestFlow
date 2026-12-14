// Email history — « Aperçu de l'email » shows the e-mail as the guest read it: GET /api/emails/history/:id/html rebuilds
// the HTML part from the text stored on the row, with the same derivation as the send (utils/guestEmailHtml.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const { buildController } = require('../domains/emails/controllers/emailsController');
const { uploadsDir } = require('../db/instancePaths');

function res() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
}

const ROWS = {
  7: {
    id: 7,
    status: 'sent',
    renderedSubject: 'Votre bain nordique du samedi 12 décembre',
    renderedBody: 'Bonjour Lina,\n\nVotre séance :\n- Date : samedi 12 décembre\n- Horaire : de 18:00 à 19:00\n\nÀ très bientôt,\nDomaine Test',
  },
};

function controller(settings = { companyName: 'Domaine Test' }) {
  return buildController({
    database: null,
    templatesModel: {},
    logModel: { findById: (id) => ROWS[Number(id)] || null },
    settingsModel: { read: () => settings },
    emailServiceFactory: () => ({}),
  });
}

test('the HTML of a history row is derived from its stored text: paragraphs, recap and sender', async () => {
  const r = res();
  await controller().historyHtml({ params: { id: '7' } }, r);
  assert.equal(r.statusCode, 200);
  const { html } = r.body;
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /Bonjour Lina,/);
  assert.match(html, /Domaine Test/);
  assert.match(html, /18:00 à 19:00/);
  assert.doesNotMatch(html, /\n- Date :/, 'the recap is laid out, not left as raw dash lines');
});

test('the text is escaped, never injected as markup', async () => {
  ROWS[8] = { id: 8, status: 'sent', renderedSubject: 's', renderedBody: 'Bonjour <script>alert(1)</script>' };
  const r = res();
  await controller().historyHtml({ params: { id: 8 } }, r);
  assert.doesNotMatch(r.body.html, /<script>alert/);
  assert.match(r.body.html, /&lt;script&gt;/);
});

test('an unknown row answers 404', async () => {
  const r = res();
  await controller().historyHtml({ params: { id: 999 } }, r);
  assert.equal(r.statusCode, 404);
});

// specs/emails/email-automation.md « Voir l'email »: the logo is decoded on first use, so the first view after a
// restart — before any send or other preview has read it — still shows it (seen without it in production, v4.21.0).
test('the first view after a restart carries the company logo, read on the spot', async () => {
  fs.mkdirSync(uploadsDir(), { recursive: true });
  const name = `history-logo-${process.pid}-${Date.now()}.png`;
  const bytes = await sharp({ create: { width: 400, height: 100, channels: 3, background: '#123456' } }).png().toBuffer();
  fs.writeFileSync(path.join(uploadsDir(), name), bytes);
  try {
    const r = res();
    await controller({ companyName: 'Domaine Test', companyLogoPath: `/uploads/${name}` }).historyHtml({ params: { id: '7' } }, r);
    assert.equal(r.statusCode, 200);
    assert.match(r.body.html, /<img class="gf-logo[^"]*" src="data:image\/png;base64,/);
  } finally {
    fs.rmSync(path.join(uploadsDir(), name), { force: true });
  }
});
