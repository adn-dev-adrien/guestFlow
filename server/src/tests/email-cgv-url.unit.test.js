// specs/reservations/terms-acceptance-record.md §3.7 — `{{cgvUrl}}` in guest emails (pinned to the version the
// guest accepted, else the current one) and the confirmation template that carries it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { refreshReadViews } = require('../db/readViews');

const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { loadTermsVersion } = require('../domains/reservations/utils/reservationEmailGraph');
const { CONFIRMATION_BODY } = require('../domains/emails/utils/guestEmailSequenceTemplates');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function ctx(settings, termsVersion) {
  return buildContext({ reservation: { id: 1 }, client: null, property: null, settings, termsVersion });
}

test('rule 26 — cgvUrl: site origin + /cgv/?v=N, trailing slash tolerated', () => {
  const c = ctx({ publicSiteOrigin: 'https://domainesolio.com/' }, 3);
  assert.equal(c.vars.cgvUrl, 'https://domainesolio.com/cgv/?v=3');
  assert.equal(c.flags.hasCgvUrl, true);
});

test('cgvUrl — empty (and the paragraph gone) when no version is published', () => {
  const c = ctx({ publicSiteOrigin: 'https://domainesolio.com' }, null);
  assert.equal(c.vars.cgvUrl, '');
  assert.equal(c.flags.hasCgvUrl, false);
  const { body } = renderTemplate({ subject: '', body: CONFIRMATION_BODY }, c);
  assert.ok(!body.includes('conditions générales'));
  assert.ok(!/\n\n\n/.test(body), 'no blank line left behind');
});

test('rule 27 — the default confirmation renders the paragraph before « Une question »', () => {
  const { body } = renderTemplate({ subject: '', body: CONFIRMATION_BODY }, ctx({ publicSiteOrigin: 'https://domainesolio.com' }, 2));
  assert.match(body, /de votre séjour ici : https:\/\/domainesolio\.com\/cgv\/\?v=2\n\nUne question/);
});

function dbWithVersions() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'P')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'C', 'M')").run();
  db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate) VALUES (1, 1, 1, '2026-10-01', '2026-10-03'), (2, 1, 1, '2026-11-01', '2026-11-03')").run();
  const ins = db.prepare("INSERT INTO terms_versions (version, markdownFr, markdownEn, htmlFr, htmlEn, variablesJson, contentHash, publishedAt) VALUES (?, '', '', '', '', '{}', 'h', '2026-09-01')");
  ins.run(1); ins.run(2);
  db.prepare("INSERT INTO terms_acceptances (reservationId, termsVersionId, acceptedAt) VALUES (1, 1, '2026-09-02')").run();
  return db;
}

test('rule 26 — loadTermsVersion: the accepted version wins over the current one', () => {
  const db = dbWithVersions();
  assert.equal(loadTermsVersion(db, 1), 1);
  assert.equal(loadTermsVersion(db, 2), 2, 'no acceptance (booked by phone) → current version');
});

test('loadTermsVersion — a schema without the CGV tables yields no link', () => {
  const db = new Database(':memory:');
  assert.equal(loadTermsVersion(db, 1), null);
});
