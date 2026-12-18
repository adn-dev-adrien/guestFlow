// specs/site/public-request-abuse-and-grouping.md rule 31 (fixed at the 2026-10-27 spec review) — the
// 15-minute summary lists one line per QUOTE with how many requests it gathered (one stay sent 13 times
// read as 13 lines), and both the immediate e-mail and the summary write the stay's dates in French
// (the immediate one printed 2027-07-01).
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildNotificationService } = require('../domains/emails/utils/notificationService');
const { buildNotificationDigest } = require('../domains/emails/models/notificationDigest');
const { testDb, property, client, reservation } = require('./testDb');

function seedDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Gîte' });
  client(db, { id: 1, firstName: 'Marie', lastName: 'Durand', email: 'm@example.fr' });
  for (let i = 1; i <= 5; i += 1) {
    reservation(db, { id: i, kind: 'devis', devisNumber: `2027-01-00${i}`, clientId: 1, propertyId: 1, startDate: `2027-07-0${i}`, endDate: `2027-07-1${i}`, adults: 2, finalPrice: 300 });
  }
  return db;
}

const settingsModel = {
  notificationSettings: () => ({ enabled: true, recipientEmail: 'owner@example.fr', fromEmail: 'noreply@example.fr', publicUrl: 'https://app.example.fr' }),
  smtpConfigured: () => true,
  decryptedSmtpSettings: () => ({}),
};

function service(db, sent, clock) {
  return buildNotificationService({
    db,
    settingsModel,
    emailServiceFactory: () => ({ isConfigured: true, send: async (m) => { sent.push(m); } }),
    pushService: { sendToPref: async () => {} },
    logger: { warn() {} },
    digest: buildNotificationDigest({ db, now: () => clock.now }),
  });
}

test('rule 31: one stay sent thirteen times is one line, with its count', async () => {
  const db = seedDb();
  const sent = [];
  const clock = { now: Date.parse('2027-03-01T10:00:00Z') };
  const svc = service(db, sent, clock);
  await svc.notifyNewSiteDevis(1);
  clock.now += 60 * 1000;
  await svc.notifyNewSiteDevis(2);
  for (let i = 0; i < 12; i += 1) { clock.now += 10 * 1000; await svc.notifyNewSiteDevis(2, { updated: true }); }
  await svc.notifyNewSiteDevis(3, { updated: true });
  await svc.notifyNewSiteDevis(3, { updated: true, messageDropped: true });
  clock.now = Date.parse('2027-03-01T10:16:00Z');
  await svc.flushDueDigests();
  const summary = sent.at(-1);
  assert.equal(summary.subject, '1 nouvelle demande du site, 1 demande mise à jour');
  const lines = summary.text.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(lines, [
    '- #2027-01-002 (nouvelle, puis 12 mises à jour) Marie Durand — Gîte, du 02/07/2027 au 12/07/2027, 300,00 €',
    '- #2027-01-003 (2 mises à jour, message non ajouté : limite atteinte) Marie Durand — Gîte, du 03/07/2027 au 13/07/2027, 300,00 €',
  ]);
});

test('rule 31: the immediate e-mail writes the stay in French dates, like the summary', async () => {
  const db = seedDb();
  const sent = [];
  const svc = service(db, sent, { now: Date.parse('2027-03-01T10:00:00Z') });
  await svc.notifyNewSiteDevis(1);
  assert.match(sent[0].text, /^Séjour : du 01\/07\/2027 au 11\/07\/2027$/m);
});
