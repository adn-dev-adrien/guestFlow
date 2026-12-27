// specs/plugins/plugins-phase-p-productisation.md rule 26 — Solio sees no difference. The six sequence emails of the six Solio stays, French and
// English, are rendered through the real preview path and what matters is checked: they render whole, they state the stay's own figures
// (the amount of the stay, the complement still to pay), and both languages state the same amounts. No text is compared byte for byte.
// specs/tech/test-suite-diet.md rule 13 — replaces the byte-for-byte golden suite.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSolioDb, STAYS } = require('./productisationGoldenFixture');

const db = buildSolioDb();
const registry = require('../plugins/sdk/registry');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { SEQUENCE_STABLE_KEYS, MAIL } = require('../domains/reservations/utils/guestEmailSequence');

registry.configure({ isActive: (id) => id === 'hourly-resources', allows: () => true });
registry.ensure('hourly-resources');

const SEASON = {
  [MAIL.NOVEMBER]: { sendDate: '2027-11-15', giftDeadline: '2027-12-15', unsubscribeUrl: 'https://guestflow.example/preferences/emails?t=abc' }, // date-literal-ok: rendered text, nothing compares these days with today
  [MAIL.JANUARY]: { sendDate: '2028-01-06', giftDeadline: '2028-02-29', unsubscribeUrl: 'https://guestflow.example/preferences/emails?t=abc' }, // date-literal-ok: rendered text, nothing compares these days with today
};

function renderAll() {
  const settings = db.prepare('SELECT * FROM app_settings LIMIT 1').get();
  const templates = db.prepare('SELECT * FROM email_templates').all();
  const out = {};
  for (const stay of STAYS) {
    const graph = loadReservationGraph(db, stay.id);
    for (const key of SEQUENCE_STABLE_KEYS) {
      const template = templates.find((t) => t.stableKey === key);
      for (const lang of ['fr', 'en']) {
        const context = buildContext({
          ...graph, settings, lang, sequence: SEASON[key] || { lastMinute: false },
        });
        const side = lang === 'en'
          ? { subject: template.subjectEn, body: template.bodyEn }
          : { subject: template.subject, body: template.body };
        out[`${stay.id}/${key}/${lang}`] = renderTemplate(side, context);
      }
    }
  }
  return out;
}

const mails = renderAll();
const text = (stay, key, lang) => {
  const { subject, body } = mails[`${stay}/${key}/${lang}`];
  return `${subject}\n\n${body}`;
};
const stayRow = (id) => db.prepare('SELECT finalPrice, complementAmount FROM reservations WHERE id = ?').get(id);

// « 1 240 € », « 6,50 € » (French) and « €1,240 », « €6.50 » (English), as numbers.
const amounts = (value, lang) => {
  const found = lang === 'fr'
    ? [...value.matchAll(/(\d[\d   ]*(?:,\d+)?)\s*€/g)].map((m) => Number(m[1].replace(/[\s  ]/g, '').replace(',', '.')))
    : [...value.matchAll(/€(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  return found.sort((a, b) => a - b);
};

test('rule 26: the six stays render their six sequence mails in both languages, whole', () => {
  assert.equal(Object.keys(mails).length, STAYS.length * SEQUENCE_STABLE_KEYS.length * 2);
  for (const [key, { subject, body }] of Object.entries(mails)) {
    assert.ok(subject.trim() && body.trim(), `${key} is empty`);
    assert.doesNotMatch(`${subject}\n${body}`, /\{\{|undefined|NaN|\[object/, key);
  }
});

test('rule 26: the confirmation states the amount of the stay as stored, in French and in English', () => {
  for (const { id } of STAYS) {
    const { finalPrice } = stayRow(id);
    assert.ok(finalPrice > 0);
    assert.deepEqual(amounts(text(id, MAIL.CONFIRMATION, 'fr'), 'fr').filter((n) => n === finalPrice), [finalPrice], `${id} fr`);
    assert.deepEqual(amounts(text(id, MAIL.CONFIRMATION, 'en'), 'en').filter((n) => n === finalPrice), [finalPrice], `${id} en`);
  }
});

test('rule 26: the arrival mail names the complement left to pay exactly when the stay has one', () => {
  for (const { id } of STAYS) {
    const { complementAmount } = stayRow(id);
    for (const lang of ['fr', 'en']) {
      const stated = amounts(text(id, MAIL.J2, lang), lang);
      assert.equal(stated.includes(complementAmount), complementAmount > 0, `${id} ${lang}: complement ${complementAmount} among ${stated}`);
    }
  }
});

test('rule 26: both languages of every mail state the same amounts', () => {
  for (const { id } of STAYS) {
    for (const key of SEQUENCE_STABLE_KEYS) {
      assert.deepEqual(amounts(text(id, key, 'fr'), 'fr'), amounts(text(id, key, 'en'), 'en'), `${id}/${key}`);
    }
  }
});
