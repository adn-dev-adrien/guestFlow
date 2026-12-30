// specs/platforms/mail-intake-on-ical-arrival.md rules 1-3, 6 — the mailbox is read only while an iCal stay of the plugin's platform awaits its mail.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const { intakesTable, readPass, mount } = require('../plugins/sdk/mailIntake');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8');

function setup({ isPlatform = (p) => p === 'acme', reader = async () => {} } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.pragma('foreign_keys = OFF');
  const state = { reads: 0, jobs: [], handlers: {}, spoken: null };
  const store = { imapHost: '', imapPort: '993', lastRunAt: '', listings: '{}' };
  const ctx = {
    db,
    log: { info() {}, warn() {} },
    settings: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
    core: { settings: { mailbox: () => ({ host: 'smtp.example.com', user: 'u', password: 'p' }) } },
    migrations: (list) => list.forEach((m) => m.up(db)),
    jobs: { every: (job) => state.jobs.push(job) },
    events: { on: (name, fn) => { state.handlers[name] = fn; } },
    staySpokenFor: (fn) => { state.spoken = fn; },
    mount() {}, attention() {}, data() {},
  };
  const base = mount(ctx, {
    table: intakesTable({ table: 'acme_intakes', refColumn: 'ref' }),
    path: '/api/acme',
    attention: { key: 'acme', rank: 1, summarize: () => null },
    bootDelayMs: 1,
    dataLabel: String,
    isPlatform,
    mappingKey: 'listings',
    createService: ({ intakes, mailboxConfig }) => ({
      runPass: () => readPass({
        intakes, settings: { mailbox: mailboxConfig, sender: () => 's' }, skipReason: () => null, classify: () => ({ ignored: 'x' }), process: () => 'pending',
        readMails: async () => { state.reads += 1; await reader(); },
      }),
    }),
  });
  // `age` is a SQLite modifier from now, so no literal date.
  const stay = ({ platform = 'acme', sourceType = 'ical', age = '-1 minutes', cancelled = false } = {}) => Number(db.prepare(`
    INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, kind, sourceType, createdAt, cancelledAt)
    VALUES (1, 1, date('now', '+30 days'), date('now', '+32 days'), ?, 'reservation', ?, datetime('now', ?), CASE WHEN ? THEN datetime('now') END)`)
    .run(platform, sourceType, age, cancelled ? 1 : 0).lastInsertRowid);
  const tie = (reservationId, status = 'pending', senderVerified = true) => {
    const id = base.intakes().insert({ messageId: `m${reservationId}`, receivedAt: new Date().toISOString(), status, senderVerified });
    base.intakes().setStatus(id, { status, reservationId });
  };
  const arrive = () => state.handlers['ical.imported']({ created: 1, updated: 0, removed: 0 });
  // The reading every start makes, taken out of the count.
  const started = async () => { await state.jobs[0].run(); state.reads = 0; };
  return { db, state, store, base, stay, tie, arrive, started };
}

test('an awaiting fiche of the platform: the import reads the mailbox', async () => {
  const s = setup();
  await s.started();
  s.stay();
  await s.arrive();
  assert.equal(s.state.reads, 1);
});

test('rule 1: another platform, not iCal, cancelled, older than 24 hours or with a mail tied never opens the mailbox', async () => {
  for (const [name, make] of [
    ['other platform', (s) => s.stay({ platform: 'other' })],
    ['manual', (s) => s.stay({ sourceType: 'manual' })],
    ['cancelled', (s) => s.stay({ cancelled: true })],
    ['old', (s) => s.stay({ age: '-25 hours' })],
    ['tied', (s) => s.tie(s.stay(), 'error')],
    ['none', () => {}],
  ]) {
    const s = setup();
    await s.started();
    make(s);
    await s.arrive();
    await s.state.jobs[0].run();
    assert.equal(s.state.reads, 0, name);
  }
});

test('rule 3: a late mail is read again every 5 minutes, then no more once tied', async () => {
  const s = setup();
  await s.started();
  const id = s.stay({ age: '-23 hours' });
  const [job] = s.state.jobs;
  assert.deepEqual([job.name, job.intervalMs], ['mail-intake', 5 * 60 * 1000]);
  await job.run();
  await job.run();
  assert.equal(s.state.reads, 2);
  s.tie(id);
  await job.run();
  assert.equal(s.state.reads, 2);
});

test('rule 1: an unverified mail tied to the fiche does not end the wait', async () => {
  const s = setup();
  await s.started();
  s.tie(s.stay(), 'proposed', false);
  await s.state.jobs[0].run();
  assert.equal(s.state.reads, 1);
});

test('rule 2b: one reading at the start and one when a property is tied, with no fiche awaiting', async () => {
  const s = setup();
  const [job] = s.state.jobs;
  await job.run();
  await job.run();
  assert.equal(s.state.reads, 1);
  s.store.listings = '{"1":"42"}';
  await job.run();
  await job.run();
  assert.equal(s.state.reads, 2);
});

test('a mailbox error is tried again on the next tick', async () => {
  const s = setup({ reader: async () => { throw new Error('imap down'); } });
  s.stay();
  await s.arrive();
  await s.state.jobs[0].run();
  assert.equal(s.state.reads, 2);
});

test('rule 8: the base speaks for a fiche with a mail tied, not merely ignored', () => {
  const s = setup();
  const [tied, ignored] = [s.stay(), s.stay()];
  s.tie(tied, 'proposed');
  s.tie(ignored, 'ignored');
  assert.deepEqual([s.state.spoken(tied), s.state.spoken(ignored), s.state.spoken(999)], [true, false, false]);
});

test('rule 6: without isPlatform the timer works as before, and the import is not listened to', async () => {
  const s = setup({ isPlatform: null });
  await s.state.jobs[0].run();
  await s.state.jobs[0].run();
  assert.equal(s.state.jobs[0].intervalMs, 15 * 60 * 1000);
  assert.equal(s.state.reads, 1);
  assert.equal(s.state.handlers['ical.imported'], undefined);
});
