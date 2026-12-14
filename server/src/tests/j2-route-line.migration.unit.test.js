// specs/guest-app/guest-app-come-to-estate.md rules 16-17 — `j2_route_line_v1`: a stored J-2 gets the route block right after its exact address block, else right after the first « - » line naming the GPS, else right before the
// arrival-time block, else is left alone; FR and EN independently, never twice, every other character untouched, `updatedAt` moved only on a change; the marker keeps it from
// putting back a block the operator deleted.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { runJ2RouteLineMigration, ROUTE_BLOCK } = require('../migrations/migrateJ2RouteLine');
const { BLOCK: TIME_BLOCK } = require('../migrations/migrateJ2ArrivalTimeLine');

const ADDRESS = '{{#if hasAddressParagraph}}{{addressParagraph}}\n{{/if}}';
const OLD = '2000-01-01 00:00:00';
const store = (body, bodyEn) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT, updatedAt TEXT)');
  db.prepare("INSERT INTO email_templates (stableKey, body, bodyEn, updatedAt) VALUES ('arrival_reminder_1d', ?, ?, ?)").run(body, bodyEn, OLD);
  return db;
};
const row = (db) => db.prepare('SELECT body, bodyEn, updatedAt FROM email_templates').get();

test('rule 16: the block goes right after the address block, FR and EN, the rest untouched', () => {
  const db = store(`A\n${ADDRESS}B {{x}}`, `A\n${ADDRESS}B`);
  assert.equal(runJ2RouteLineMigration(db), 1);
  const r = row(db);
  assert.equal(r.body, `A\n${ADDRESS}${ROUTE_BLOCK}B {{x}}`);
  assert.equal(r.bodyEn, `A\n${ADDRESS}${ROUTE_BLOCK}B`);
  assert.notEqual(r.updatedAt, OLD);
});

test('rule 16: without an address block it goes right before the arrival-time block', () => {
  const db = store(`A\n${TIME_BLOCK}\nB`, `A\n${TIME_BLOCK}\nB`);
  assert.equal(runJ2RouteLineMigration(db), 1);
  assert.equal(row(db).body, `A\n${ROUTE_BLOCK}${TIME_BLOCK}\nB`);
});

test('rule 16: with neither, the template is left alone and updatedAt does not move', () => {
  const db = store('Un texte libre', 'Free text');
  assert.equal(runJ2RouteLineMigration(db), 0);
  assert.deepEqual(row(db), { body: 'Un texte libre', bodyEn: 'Free text', updatedAt: OLD });
});

test('rule 16: FR and EN are judged on their own', () => {
  const db = store(`A\n${ADDRESS}B`, 'Free text');
  assert.equal(runJ2RouteLineMigration(db), 1);
  const r = row(db);
  assert.equal(r.body, `A\n${ADDRESS}${ROUTE_BLOCK}B`);
  assert.equal(r.bodyEn, 'Free text');
  const noEnglish = store(`A\n${ADDRESS}B`, null);
  assert.equal(runJ2RouteLineMigration(noEnglish), 1);
  assert.equal(row(noEnglish).bodyEn, null);
});

test('rule 16: idempotent — a second run, or a template already holding the block, changes nothing', () => {
  const db = store(`A\n${ADDRESS}B`, `A\n${ADDRESS}B`);
  runJ2RouteLineMigration(db);
  const once = row(db);
  assert.equal(runJ2RouteLineMigration(db), 0);
  assert.deepEqual(row(db), once);
  assert.equal(once.body.split('hasRouteAppParagraph').length - 1, 1, 'the block appears once');
  assert.equal(once.bodyEn.split('hasRouteAppParagraph').length - 1, 1);
});

test('rule 16: the shipped defaults already hold the block, so the migration finds nothing to add', () => {
  assert.ok(sequence.J2_BODY.includes('hasRouteAppParagraph') && sequence.J2_BODY_EN.includes('hasRouteAppParagraph'));
  const db = store(sequence.J2_BODY, sequence.J2_BODY_EN);
  assert.equal(runJ2RouteLineMigration(db), 0);
});

test('rule 17: the one-shot marker — wired in the database module so a block the operator deletes later is not put back', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'migrations', 'steps', 'guestEmailSequence.js'), 'utf8');
  assert.match(source, /migrationName = 'j2_route_line_v1';\s+if \(!db\.prepare\('SELECT 1 FROM migrations WHERE name = \?'\)\.get\(migrationName\)\)/);
  assert.match(source, /j2_arrival_time_line_v1[\s\S]*j2_route_line_v1/, 'runs after the arrival-time line migration');
});

test('rule 16: a J-2 whose address was written by hand gets the block right after its GPS line, FR and EN', () => {
  const fr = (block) => `Pour venir\n- Tapez « Le Domaine » dans votre GPS (1 chemin du Lac), ou notre site : https://example.test/contact/\n${block}- Roulez doucement.\n`;
  const en = (block) => `Getting here\n- Enter « Le Domaine » in your GPS (1 chemin du Lac).\n${block}- Drive slowly.\n${TIME_BLOCK}\n`;
  const db = store(fr(''), en(''));
  assert.equal(runJ2RouteLineMigration(db), 1);
  assert.equal(row(db).body, fr(ROUTE_BLOCK));
  assert.equal(row(db).bodyEn, en(ROUTE_BLOCK), 'the GPS line wins over the arrival-time block');
  assert.equal(runJ2RouteLineMigration(db), 0);
});
