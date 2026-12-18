// Fixed at the 2026-10-27 spec review (specs/site/site-booking-notifications.md rule 17): the operator's
// new-reservation e-mail and push name the platform as every page does — « GreenGo », « Gîtes de
// France » — never the stored key « Greengo » / « GitesDeFrance », when the iCal source has no name.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildNotificationService } = require('../domains/emails/utils/notificationService');
const { testDb, property, reservation } = require('./testDb');

function seed(platform) {
  const db = testDb();
  property(db, { id: 1, name: 'La Granja' });
  reservation(db, {
    id: 200, kind: 'reservation', propertyId: 1, startDate: '2027-10-01', endDate: '2027-10-05', icalOriginalSummary: 'Jean',
    platform, sourcePlatformKey: platform,
  });
  return db;
}

async function notify(platform) {
  const sent = [];
  const pushes = [];
  const svc = buildNotificationService({
    db: seed(platform),
    settingsModel: {
      notificationSettings: () => ({ enabled: true, icalReservationEnabled: true, recipientEmail: 'owner@example.com', fromEmail: 'n@example.com', publicUrl: 'https://app.example.com' }),
      smtpConfigured: () => true,
      decryptedSmtpSettings: () => ({ host: 'smtp', fromEmail: 'n@example.com' }),
    },
    emailServiceFactory: () => ({ isConfigured: true, send: async (m) => { sent.push(m); return { ok: true }; } }),
    pushService: { sendToPref: async (pref, payload) => { pushes.push(payload); } },
    logger: { warn() {}, error() {} },
  });
  await svc.notifyNewIcalReservation(200);
  return { email: sent[0], push: pushes[0] };
}

test('GreenGo and Gîtes de France read as such in the e-mail subject, its body and the push title', async () => {
  for (const [key, name] of [['Greengo', 'GreenGo'], ['GitesDeFrance', 'Gîtes de France']]) {
    const { email, push } = await notify(key);
    assert.equal(email.subject, `Nouvelle réservation ${name} — La Granja`);
    assert.match(email.text, new RegExp(`Plateforme : ${name}`));
    assert.equal(push.title, `Nouvelle réservation ${name}`);
  }
});
