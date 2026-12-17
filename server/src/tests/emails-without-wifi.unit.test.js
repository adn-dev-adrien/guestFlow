// specs/emails/guest-email-sequence.md rule 40 and specs/emails/guest-email-texts-made-simple.md rule 59 — the guest e-mails say nothing about the Wi-Fi: the shipped templates
// no longer place it, and the boot migration takes it out of the stored ones.

const test = require('node:test');
const assert = require('node:assert/strict');

const { setup } = require('./emailTextsFixture');
const arrivalFactsModel = require('../domains/reservations/models/propertyArrivalFactsModel');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');
const sinceV4300 = require('../migrations/steps/sinceV4300');

test('rule 40: the J-7 and the J-2 carry no Wi-Fi text, whatever the property switch and the arrival facts', () => {
  const { db, reservationId } = setup();
  arrivalFactsModel.buildModel(db).save(1, { address: '12 chemin des Prés', accessFr: 'Porte bleue.', wifiName: 'Gite', wifiPassword: 'pres2026' });
  for (const hasWifi of [0, 1]) {
    db.prepare('UPDATE properties SET hasWifi = ? WHERE id = 1').run(hasWifi);
    const graph = loadReservationGraph(db, reservationId);
    for (const key of ['arrival_reminder_7d', 'arrival_reminder_1d']) {
      const t = db.prepare('SELECT * FROM email_templates WHERE stableKey = ?').get(key);
      for (const lang of ['fr', 'en']) {
        const side = lang === 'en' ? { subject: t.subjectEn || t.subject, body: t.bodyEn || t.body } : t;
        const out = renderTemplate(side, buildContext({ ...graph, settings: {}, lang })).body;
        assert.doesNotMatch(out, /wi-?fi|pres2026/i, `${key} ${lang} hasWifi=${hasWifi}`);
      }
    }
  }
});

test('rule 40: the migration strips the Wi-Fi blocks from the stored templates, drops the two stay texts, and runs once', () => {
  const { db } = setup();
  const j7 = "Un.\n\n{{#if hasTravelLight}}{{travelLightParagraph}}\n\n{{/if}}{{#if hasWifiParagraph}}{{wifiParagraph}}\n\n{{/if}}{{#if hasLocalProducts}}{{localProductsParagraph}}\n\n{{/if}}Fin";
  const j2 = "Arrivée\n{{#if hasAccessParagraph}}{{accessParagraph}}\n{{/if}}{{#if hasArrivalWifiParagraph}}{{arrivalWifiParagraph}}\n{{/if}}{{#if hasArrivalTimeParagraph}}{{arrivalTimeParagraph}}{{/if}}\n{{wifiParagraph}}";
  db.prepare("UPDATE email_templates SET body = ?, bodyEn = ? WHERE stableKey = 'arrival_reminder_7d'").run(j7, j7);
  db.prepare("UPDATE email_templates SET body = ?, bodyEn = NULL WHERE stableKey = 'arrival_reminder_1d'").run(j2);
  // Production stores some bodies as BLOBs (the bath-session confirmations): left as they are.
  const blobId = db.prepare("SELECT id FROM email_templates WHERE stableKey NOT IN ('arrival_reminder_7d', 'arrival_reminder_1d') LIMIT 1").get().id;
  db.prepare('UPDATE email_templates SET body = ? WHERE id = ?').run(Buffer.from('Séance'), blobId);
  db.prepare("INSERT INTO stay_texts (key, propertyId, fr) VALUES ('noWifi', 0, 'x'), ('wifiParagraph', 0, 'y'), ('house', 0, 'z')").run();
  db.prepare("DELETE FROM migrations WHERE name = 'emails_without_wifi_v1'").run();

  sinceV4300.run(db);
  const body = (key, column) => db.prepare(`SELECT ${column} AS v FROM email_templates WHERE stableKey = ?`).get(key).v;
  const expected7 = "Un.\n\n{{#if hasTravelLight}}{{travelLightParagraph}}\n\n{{/if}}{{#if hasLocalProducts}}{{localProductsParagraph}}\n\n{{/if}}Fin";
  assert.equal(body('arrival_reminder_7d', 'body'), expected7);
  assert.equal(body('arrival_reminder_7d', 'bodyEn'), expected7);
  assert.equal(body('arrival_reminder_1d', 'body'),
    'Arrivée\n{{#if hasAccessParagraph}}{{accessParagraph}}\n{{/if}}{{#if hasArrivalTimeParagraph}}{{arrivalTimeParagraph}}{{/if}}\n');
  assert.equal(body('arrival_reminder_1d', 'bodyEn'), null);
  assert.deepEqual(db.prepare('SELECT key FROM stay_texts').all(), [{ key: 'house' }]);
  assert.deepEqual(db.prepare('SELECT body FROM email_templates WHERE id = ?').get(blobId).body, Buffer.from('Séance'));

  db.prepare("UPDATE email_templates SET body = ? WHERE stableKey = 'arrival_reminder_7d'").run(j7);
  sinceV4300.run(db);
  assert.equal(body('arrival_reminder_7d', 'body'), j7, 'the second run is a no-op');
});
