// specs/site/site-welcome-badges-groups-contact.md rule 30 — `send({ replyTo })`: the contact form's e-mail
// answers to the visitor. Own SMTP sets it (and sets nothing when absent); the shared platform sender uses
// it in place of its default Reply-To, the company.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createEmailService } = require('../domains/settings/utils/emailService');

const sent = [];
const transportFactory = () => ({ sendMail: async (payload) => { sent.push(payload); return { messageId: 'x' }; } });
const OWN = { host: 'smtp.example.com', port: 587, fromEmail: 'contact@domaine.test', fromName: 'Domaine' };
const PLATFORM_ENV = {
  GUESTFLOW_MANAGED: '1',
  GUESTFLOW_PLATFORM_SMTP_HOST: 'smtp.platform.test',
  GUESTFLOW_PLATFORM_SMTP_PORT: '587',
  GUESTFLOW_PLATFORM_SMTP_FROM: 'noreply@guestflow.test',
};

test('rule 30: own SMTP — Reply-To is the one given', async () => {
  sent.length = 0;
  const svc = createEmailService(OWN, { transportFactory, env: {} });
  await svc.send({ to: 'op@domaine.test', subject: 's', text: 't', replyTo: 'visiteur@example.com' });
  assert.equal(sent[0].replyTo, 'visiteur@example.com');
});

test('rule 30: own SMTP — without replyTo the message carries none (nothing changes for the other e-mails)', async () => {
  sent.length = 0;
  const svc = createEmailService(OWN, { transportFactory, env: {} });
  await svc.send({ to: 'op@domaine.test', subject: 's', text: 't' });
  assert.equal('replyTo' in sent[0], false);
});

test('rule 30: platform sender — the given Reply-To replaces the company, which stays the default', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-reply-to-'));
  try {
    sent.length = 0;
    const svc = createEmailService({ host: '', fromEmail: 'claire@aulnes.fr', fromName: 'Aulnes' }, {
      env: PLATFORM_ENV, transportFactory, counterFile: path.join(dir, 'platform-mail.json'),
    });
    await svc.send({ to: 'op@domaine.test', subject: 's', text: 't', replyTo: 'visiteur@example.com' });
    await svc.send({ to: 'op@domaine.test', subject: 's', text: 't' });
    assert.equal(sent[0].replyTo, 'visiteur@example.com');
    assert.equal(sent[1].replyTo, 'claire@aulnes.fr');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
