/**
 * The confirmation email fired by a confirmed online payment, gated by the confirmation template's
 * own mode (specs/emails/no-automatic-email-without-approval.md §3 rule 11, specs/settings/settings-rationalization.md
 * rule 17b).
 *
 * A paid link is not an operator action: nobody read that email before it left. With the template in
 * « manual », the confirmation must be PROPOSED — queued for review — and never sent. In « auto », it
 * leaves straight away.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildGatedConfirmationSender } = require('../domains/reservations/utils/reservationEmailSender');
const guestEmailSendsModel = require('../domains/emails/models/guestEmailSendsModel');
const { testDb, property, client, reservation } = require('./testDb');

const CONFIRMATION = {
  id: 31, stableKey: 'reservation_confirmation', enabled: 1,
  subject: 'Confirmation', body: 'Bonjour {{clientFirstName}}', subjectEn: '', bodyEn: '',
};

function fixture({ autoSendEnabled, template = CONFIRMATION } = {}) {
  const stored = template && autoSendEnabled !== undefined
    ? { ...template, sendMode: autoSendEnabled ? 'auto' : 'manual' }
    : template;
  const db = testDb();
  client(db, { id: 1, firstName: 'Léa', lastName: 'Roy', email: 'lea@r.fr' });
  property(db, { id: 1, name: 'Villa A' });
  reservation(db, { id: 500, clientId: 1, propertyId: 1, startDate: '2026-08-10', endDate: '2026-08-12', createdAt: '2026-07-01 10:00:00' });

  const queued = [];
  const logged = [];
  const sent = [];
  const sender = buildGatedConfirmationSender({
    database: db,
    templatesModel: { findByStableKey: (k) => (stored && stored.stableKey === k ? stored : undefined) },
    logModel: { insert: (row) => { logged.push(row); return { id: logged.length }; } },
    settingsModel: {
      // The sequence is active since before the booking (specs/emails/guest-email-sequence.md rule 16).
      read: () => ({ companyName: 'Solio', guestSequenceStartDate: '2026-06-01' }),
      decryptedSmtpSettings: () => ({ host: 'smtp', fromEmail: 'f@x' }),
    },
    emailServiceFactory: () => ({ isConfigured: true, send: async (msg) => { sent.push(msg); } }),
    ledger: guestEmailSendsModel.buildModel(db),
    preferences: { ensureToken: () => '' },
    queueModel: {
      // Same idempotency contract as the real model's INSERT OR IGNORE.
      add: (templateId, reservationId) => {
        const key = `${templateId}/${reservationId}`;
        if (queued.includes(key)) return false;
        queued.push(key);
        return true;
      },
    },
  });
  return { sender, queued, logged, sent };
}

test('template « auto »: the confirmation is mailed straight away, nothing is queued', async () => {
  const f = fixture({ autoSendEnabled: true });
  const res = await f.sender(500);

  assert.equal(res.sent, true);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].to, 'lea@r.fr');
  assert.deepEqual(f.queued, []);
});

test('template « manual »: nothing is sent, the confirmation waits in the queue', async () => {
  const f = fixture({ autoSendEnabled: false });
  const res = await f.sender(500);

  assert.equal(res.sent, false);
  assert.equal(res.reason, 'template-manual');
  assert.equal(res.queued, true);
  assert.equal(f.sent.length, 0, 'no mail left the building');
  assert.deepEqual(f.queued, ['31/500']);
  // Nothing was attempted, so the history stays clean — the queue is the record of what is waiting.
  assert.deepEqual(f.logged, []);
});

test('template « manual »: the webhook and the poll cron racing on one payment queue it once', async () => {
  const f = fixture({ autoSendEnabled: false });
  await f.sender(500);
  const second = await f.sender(500);

  assert.equal(second.queued, true, 'the second caller still reports the pair as queued');
  assert.deepEqual(f.queued, ['31/500'], 'but only one row exists');
});

test('a disabled confirmation template is not queued either', async () => {
  // « Désactivé » is a deliberate « never send this ». Queuing it would push the operator to send by
  // hand exactly what they turned off.
  const f = fixture({ autoSendEnabled: false, template: { ...CONFIRMATION, enabled: 0 } });
  const res = await f.sender(500);

  assert.equal(res.reason, 'no-template');
  assert.deepEqual(f.queued, []);
});

test('a missing confirmation template is a no-op, not a crash', async () => {
  const f = fixture({ autoSendEnabled: false, template: null });
  const res = await f.sender(500);

  assert.equal(res.reason, 'no-template');
  assert.deepEqual(f.queued, []);
});

test('a queue failure never breaks the payment flow', async () => {
  const errors = [];
  const db = testDb();
  const sender = buildGatedConfirmationSender({
    database: db,
    templatesModel: { findByStableKey: () => CONFIRMATION },
    logModel: { insert: () => ({ id: 1 }) },
    settingsModel: { read: () => ({}), decryptedSmtpSettings: () => ({}) },
    emailServiceFactory: () => ({ isConfigured: true, send: async () => {} }),
    queueModel: { add: () => { throw new Error('database is locked'); } },
    onQueueError: (err) => errors.push(err.message),
  });

  const res = await sender(500);
  assert.equal(res.sent, false);
  assert.equal(res.reason, 'queue-failed');
  assert.deepEqual(errors, ['database is locked']);
});

test('a template stored without any mode does not mail the guest', async () => {
  const f = fixture({ autoSendEnabled: undefined });
  // No `sendMode` → not an explicit « auto » → fail closed.
  const res = await f.sender(500);
  assert.equal(res.sent, false);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.queued, ['31/500']);
});
