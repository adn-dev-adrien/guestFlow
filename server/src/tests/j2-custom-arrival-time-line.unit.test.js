// specs/guest-app/guest-app-arrival-time.md rule 29bis — a J-2 rewritten by hand: its one hour line is kept for a stay without the app and replaced by the
// app's sentence with it; FR and EN independently; two lines or none, or a template already done: left alone.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { runJ2CustomArrivalTimeLineMigration } = require('../migrations/migrateJ2CustomArrivalTimeLine');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');

const FR_LINE = '- Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail, et nous serons là pour vous recevoir.';
const EN_LINE = '- Could you tell us roughly when you expect to arrive? A simple reply to this email, and we will be there to greet you.';
const APP = '{{#if hasArrivalTimeAppParagraph}}{{arrivalTimeAppParagraph}}{{/if}}';
const OLD = '2000-01-01 00:00:00';
const store = (body, bodyEn) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT, updatedAt TEXT)');
  db.prepare("INSERT INTO email_templates (stableKey, body, bodyEn, updatedAt) VALUES ('arrival_reminder_1d', ?, ?, ?)").run(body, bodyEn, OLD);
  return db;
};
const row = (db) => db.prepare('SELECT body, bodyEn, updatedAt FROM email_templates').get();

test('rule 29bis: the hand-written hour line is wrapped, FR and EN, the rest untouched', () => {
  const db = store(`Votre arrivée\n${FR_LINE}\n{{#if cautionNotReceived}}x{{/if}}`, `Your arrival\n${EN_LINE}\nend`);
  assert.equal(runJ2CustomArrivalTimeLineMigration(db), 1);
  const r = row(db);
  assert.equal(r.body, `Votre arrivée\n${APP}{{#if hasArrivalTimeParagraph}}${FR_LINE}{{/if}}\n{{#if cautionNotReceived}}x{{/if}}`);
  assert.equal(r.bodyEn, `Your arrival\n${APP}{{#if hasArrivalTimeParagraph}}${EN_LINE}{{/if}}\nend`);
  assert.notEqual(r.updatedAt, OLD);
  assert.equal(runJ2CustomArrivalTimeLineMigration(db), 0, 'never twice');
});

test('rule 29bis: the app sentence with the stay link, the operator\'s own words without it', () => {
  const db = store(`A\n${FR_LINE}\nB`, null);
  runJ2CustomArrivalTimeLineMigration(db);
  const { body } = row(db);
  const render = (flags, vars = {}) => renderTemplate({ subject: '', body }, { flags, vars }).body;
  const withApp = render({ hasArrivalTimeAppParagraph: true, hasArrivalTimeParagraph: false }, { arrivalTimeAppParagraph: '- Dans l\'appli : https://s.test/s/x' });
  const without = render({ hasArrivalTimeAppParagraph: false, hasArrivalTimeParagraph: true });
  assert.equal(withApp, 'A\n- Dans l\'appli : https://s.test/s/x\nB');
  assert.equal(without, `A\n${FR_LINE}\nB`);
});

test('rule 29bis: no line, two lines, or a template that already has the app block: left alone', () => {
  for (const body of ['A\nB', `${FR_LINE}\n${FR_LINE}`, `${APP}\n${FR_LINE}`]) {
    const db = store(body, null);
    assert.equal(runJ2CustomArrivalTimeLineMigration(db), 0, body);
    assert.equal(row(db).updatedAt, OLD);
  }
});
