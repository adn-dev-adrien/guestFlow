// specs/emails/guest-email-sequence.md rule 40 and specs/emails/guest-email-texts-made-simple.md rule 59 — the guest e-mails say nothing about the Wi-Fi: the shipped templates
// no longer place it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { setup } = require('./emailTextsFixture');
const arrivalFactsModel = require('../domains/reservations/models/propertyArrivalFactsModel');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');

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
