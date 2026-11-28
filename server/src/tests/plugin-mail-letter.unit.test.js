// specs/emails/guest-email-branding.md rule 8 (loop R32, 2026-11-28) and specs/plugins/plugins-phase-1-sdk.md rule 60 (SDK 2.39.0) — a plugin's guest e-mail wears the house letter:
// `ctx.mail.send({ letter: true, lang })` derives the HTML from the text with the logo, the colours and the night variant of the Settings, keeps the plugin's own attachments beside the
// logo's, and ignores the plugin's own HTML; without `letter` nothing changes.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const Database = require('better-sqlite3');

const { createContext } = require('../plugins/sdk/createContext');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { satisfies } = require('../utils/semverRange');
const { uploadsDir } = require('../utils/instancePaths');

fs.mkdirSync(uploadsDir(), { recursive: true });
async function writeLogo(name, color) {
  fs.writeFileSync(path.join(uploadsDir(), name), await sharp({ create: { width: 600, height: 300, channels: 3, background: color } }).png().toBuffer());
  return `/uploads/${name}`;
}

const SETTINGS = { companyName: 'Domaine Solio', emailColorPage: '#F5F0E6' };
const sent = [];
const ctxWith = (settings) => createContext('letter-probe', {
  db: new Database(':memory:'), settingsModel: () => ({}), mailService: () => ({ send: async (message) => { sent.push(message); return { messageId: 'm1' }; } }), houseSettings: () => settings,
});
const TEXT = 'Bonjour Marie,\n\nVotre bon cadeau est prêt.\n\nCode : ABCD-EFGH';
const PDF = { filename: 'bon.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' };

test('rule 8: the SDK is at 2.39.0 or later, the version that gives a plugin the letter', () => {
  assert.ok(satisfies(SDK_VERSION, '>=2.39.0'));
});

test('rule 8: letter: true dresses the plugin mail — logo inline, house colours, night variant — and keeps its PDF and its text', async () => {
  const day = await writeLogo('plugin-letter-day.png', '#2F5D46');
  const night = await writeLogo('plugin-letter-night.png', '#F5F0E6');
  sent.length = 0;
  const result = await ctxWith({ ...SETTINGS, companyLogoPath: day, companyLogoDarkPath: night }).mail.send({
    to: 'marie@example.test', subject: 'Votre bon', text: TEXT, html: '<p style="color:red">bare</p>', attachments: [PDF], key: 'probe', letter: true, lang: 'fr',
  });
  assert.equal(result.messageId, 'm1');
  const [message] = sent;
  assert.equal(message.text, TEXT);
  assert.match(message.html, /color-scheme/);
  assert.match(message.html, /class="gf-card"/);
  assert.match(message.html, /src="cid:gf-logo-day@guestflow"/);
  assert.match(message.html, /gf-logo-night/);
  assert.match(message.html, /#F5F0E6/);
  assert.doesNotMatch(message.html, /color:red/, 'the plugin\'s own HTML is not the letter');
  assert.deepEqual(message.attachments.map((a) => a.cid || a.filename).sort(), ['bon.pdf', 'gf-logo-day@guestflow', 'gf-logo-night@guestflow']);
});

test('rule 8: letter: true with no logo stored still wears the letter, and lang en reaches the document', async () => {
  sent.length = 0;
  await ctxWith(SETTINGS).mail.send({
    to: 'a@example.test', subject: 'Your voucher', text: TEXT, letter: true, lang: 'en',
  });
  assert.match(sent[0].html, /<html lang="en"/);
  assert.equal(sent[0].attachments, undefined);
});

test('rule 8: without letter the plugin mail leaves exactly as before — its own HTML, its own attachments', async () => {
  sent.length = 0;
  await ctxWith(SETTINGS).mail.send({
    to: 'a@example.test', subject: 'S', text: TEXT, html: '<p>own</p>', attachments: [PDF],
  });
  assert.deepEqual(sent[0], {
    to: 'a@example.test', subject: 'S', text: TEXT, html: '<p>own</p>', attachments: [PDF],
  });
});
