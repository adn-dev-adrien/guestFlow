// specs/hosting/public-demo-mode.md rule 4 — a demo sends no e-mail; every send runs to its end and is logged « simulated ».
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { createEmailService } = require('../domains/settings/utils/emailService');
const settingsModel = require('../domains/settings/models/settingsModel');
const emailLogModel = require('../domains/emails/models/emailLogModel');

const SMTP = { host: 'smtp.provider.example', port: 587, user: 'u', password: 'p', fromEmail: 'gite@example.com' };
const forbidden = () => { throw new Error('a demo must not build an SMTP transport'); };
const inDemo = (fn) => async () => {
  process.env.GUESTFLOW_DEMO = '1';
  try { await fn(); } finally { delete process.env.GUESTFLOW_DEMO; }
};

test('rule 4: with an SMTP or a platform mail configured, or none, the message is only rendered', inDemo(async () => {
  const platform = { GUESTFLOW_DEMO: '1', GUESTFLOW_PLATFORM_SMTP_HOST: 'mail.example', GUESTFLOW_MAIL_OUTBOX: '' };
  for (const settings of [SMTP, {}]) {
    const service = createEmailService(settings, { transportFactory: forbidden, env: platform });
    assert.equal(service.isConfigured, true);
    assert.equal(service.viaPlatform, false);
    const info = await service.send({ to: 'guest@example.com', subject: 'Bonjour', text: 't' });
    assert.match(info.message, /"subject":"Bonjour"/);
  }
  assert.equal(settingsModel.smtpConfigured(), true);
}));

const row = { templateId: 1, reservationId: 1, status: 'sent', renderedSubject: 's', renderedBody: 'b', recipientEmail: 'guest@example.com' };

test('rule 4: the history records a send as simulated, a hand-marked one stays manual, and it still counts as sent', inDemo(() => {
  db.pragma('foreign_keys = OFF');
  assert.equal(emailLogModel.insert({ ...row, channel: 'smtp' }).channel, 'simulated');
  assert.equal(emailLogModel.insert({ ...row, channel: 'manual' }).channel, 'manual');
  assert.equal(emailLogModel.sentCountFor(1, 1), 1);
}));

test('outside a demo nothing changes: an SMTP send is logged smtp and an unconfigured server is refused', () => {
  assert.equal(emailLogModel.insert({ ...row, channel: 'smtp' }).channel, 'smtp');
  assert.equal(createEmailService({}, { env: {} }).isConfigured, false);
});
