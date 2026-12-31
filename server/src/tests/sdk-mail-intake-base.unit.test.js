// specs/plugins/sdk-mail-intake-base.md — the shared mail-intake base, proved with a fake plugin (table `fake_intakes`, column `ref`).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const sdk = require('../plugins/sdk');
const { intakesTable, readPass, mount, summarizeMails } = sdk.mailIntake;

const table = (waitingStatuses) => intakesTable({ table: 'fake_intakes', refColumn: 'ref', waitingStatuses });

function modelOf(waitingStatuses) {
  const t = table(waitingStatuses);
  const db = new Database(':memory:');
  for (const m of t.migrations) m.up(db);
  return { db, model: t.buildModel(db), t };
}

const row = (n, extra = {}) => ({ messageId: `m${n}`, receivedAt: `2026-12-0${n}T10:00:00.000Z`, ref: `R${n}`, parsed: { n }, status: 'pending', ...extra });

test('rule 1: the four migrations carry the historical names and create the table, the index and the columns', () => {
  const t = table();
  assert.deepEqual(t.migrations.map((m) => m.name), ['intakes_table_v1', 'intakes_sender_verified_v2', 'intakes_parser_version_v3', 'intakes_sender_check_v4']);
  const { db } = modelOf();
  const cols = db.prepare('PRAGMA table_info(fake_intakes)').all().map((c) => c.name);
  assert.ok(['ref', 'senderVerified', 'parserVersion', 'senderCheck'].every((c) => cols.includes(c)));
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_fake_intakes_reservation'").get());
});

test('rule 1: the sender-verified migration keeps applied rows trusted and distrusts open ones', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE fake_intakes (id INTEGER PRIMARY KEY, messageId TEXT, status TEXT, appliedAt TEXT, ref TEXT)');
  db.exec("INSERT INTO fake_intakes (messageId, status, appliedAt) VALUES ('a', 'applied', '2026-01-01'), ('b', 'pending', NULL)"); // date-literal-ok: a stored stamp, never compared with today
  const t = table();
  t.addSenderVerifiedColumn(db);
  t.addSenderVerifiedColumn(db);
  assert.deepEqual(db.prepare('SELECT senderVerified AS v FROM fake_intakes ORDER BY id').all().map((r) => r.v), [1, 0]);
});

test('rule 1: waitingStatuses enter refAlreadyHandled and listAttention; without them neither', () => {
  for (const waiting of [['needs_x'], []]) {
    const { model } = modelOf(waiting);
    const first = model.insert(row(1, { status: 'needs_x' }));
    const second = model.insert(row(2, { ref: 'R1' }));
    assert.equal(model.refAlreadyHandled('R1', second), waiting.length === 1);
    assert.equal(model.listAttention('2026-12-01T00:00:00.000Z').some((i) => i.id === first), waiting.length === 1); // date-literal-ok: the clock is passed in
    assert.equal(model.get(first).parsed.n, 1);
  }
});

test('rule 1: insert reads the reference under the column name, a duplicate message stores nothing, a verified sender is the default', () => {
  const { model } = modelOf();
  const id = model.insert(row(1));
  assert.equal(model.get(id).ref, 'R1');
  assert.equal(model.get(id).senderVerified, true);
  assert.equal(model.insert(row(1)), null);
  assert.equal(model.count(), 1);
});

test('rule 1: has forgets a parse failure of another parser version, never a dismissed one', () => {
  const { model } = modelOf();
  const a = model.insert({ messageId: 'a', receivedAt: '2026-12-01T00:00:00Z', status: 'error', error: 'x', parserVersion: '1' }); // date-literal-ok: a stored stamp, never compared with today
  const b = model.insert({ messageId: 'b', receivedAt: '2026-12-01T00:00:00Z', status: 'error', error: 'x', parserVersion: '1' }); // date-literal-ok: a stored stamp, never compared with today
  model.dismiss(b);
  assert.equal(model.has('a', '1'), true);
  assert.equal(model.has('a', '2'), false);
  assert.equal(model.get(a), null);
  assert.equal(model.has('b', '2'), true);
});

function pass(mails, overrides = {}) {
  const { model } = modelOf();
  const seen = [];
  const deps = {
    intakes: model,
    settings: { mailbox: () => ({ host: 'imap.test', user: 'u', password: 'p' }), sender: () => 'x@test' },
    readMails: async (cfg, h) => { seen.push(cfg); for (const m of mails) h.onMail({ receivedAt: '2026-12-01T10:00:00.000Z', authenticated: true, ...m }); if (overrides.cap) h.onCap(overrides.cap); }, // date-literal-ok: read against the injected clock below
    parserVersion: '9',
    now: () => new Date('2026-12-10T00:00:00.000Z'), // date-literal-ok: the injected clock
    skipReason: () => null,
    classify: (mail) => (mail.kind === 'booking' ? { booking: { n: 1 }, ref: mail.ref } : mail.kind === 'broken' ? { error: 'illisible' } : { ignored: 'Autre type de mail' }),
    process: () => 'pending',
    ...overrides,
  };
  delete deps.cap;
  return { model, seen, run: () => readPass(deps) };
}

test('rules 2-3: the mailbox gate comes first, then the plugin skip reason', async () => {
  const unconfigured = pass([], { settings: { mailbox: () => ({}), sender: () => '' }, skipReason: () => 'nothing mapped' });
  assert.deepEqual(await unconfigured.run(), { skipped: 'Boîte mail non configurée' });
  assert.deepEqual(await pass([], { skipReason: () => 'nothing mapped' }).run(), { skipped: 'nothing mapped' });
});

test('rules 2-4: booking mails are read, other mails and oversized mails are remembered but not counted', async () => {
  const p = pass([{ messageId: 'a', kind: 'booking', ref: 'R1' }, { messageId: 'b', kind: 'other' }, { messageId: 'c', skipped: true }]);
  assert.deepEqual(await p.run(), { read: 1, pending: 1 });
  assert.equal(p.model.count(), 1);
  assert.equal(p.seen[0].sender, 'x@test');
});

test('rules 2-3: a parse failure is `error` for a verified sender and `ignored` otherwise, stamped with the parser version', async () => {
  const p = pass([{ messageId: 'a', kind: 'broken' }, { messageId: 'b', kind: 'broken', authenticated: false }], { process: () => 'x' });
  assert.deepEqual(await p.run(), { read: 2 });
  assert.equal(p.model.has('a', '9'), true);
  assert.equal(p.model.has('b', '9'), true);
  assert.equal(p.model.has('a', '10'), false);
});

test('rules 2-3: SQLITE_BUSY stores nothing and the mail is read again; any other throw is remembered as « Erreur de lecture »', async () => {
  let busy = true;
  const p = pass([{ messageId: 'a', kind: 'booking', ref: 'R1' }, { messageId: 'b', kind: 'booking', ref: 'R2' }], {
    classify: (mail) => {
      if (mail.messageId === 'a' && busy) { throw Object.assign(new Error('locked'), { code: 'SQLITE_BUSY' }); }
      if (mail.messageId === 'b') throw new Error('boom');
      return { booking: {}, ref: 'R1' };
    },
    process: () => 'pending',
  });
  await p.run();
  assert.equal(p.model.has('a'), false);
  assert.equal(p.model.get(1).error, 'Erreur de lecture : boom');
  busy = false;
  assert.deepEqual(await p.run(), { read: 1, pending: 1 });
});

test('rules 2-3: an intake whose process throws is recorded « Erreur inattendue » and the loop goes on', async () => {
  const p = pass([{ messageId: 'a', kind: 'booking', ref: 'R1' }, { messageId: 'b', kind: 'booking', ref: 'R2' }], {
    process: (intake) => { if (intake.ref === 'R1') throw new Error('bad'); return 'applied'; },
  });
  assert.deepEqual(await p.run(), { read: 2, error: 1, applied: 1 });
  assert.equal(p.model.get(1).error, 'Erreur inattendue : bad');
});

test('rule 2: a pass that hit the cap reports the mails left unread; under the cap it reports nothing', async () => {
  assert.equal((await pass([], { cap: { notRead: 340, limit: 200 } }).run()).unread, 340);
  assert.equal('unread' in await pass([]).run(), false);
});

test('rule 2: ignored rows older than 31 days are purged before the read', async () => {
  const p = pass([]);
  p.model.insert({ messageId: 'old', receivedAt: '2026-10-01T00:00:00Z', status: 'ignored' }); // date-literal-ok: read against the injected clock
  p.model.insert({ messageId: 'recent', receivedAt: '2026-12-05T00:00:00Z', status: 'ignored' }); // date-literal-ok: read against the injected clock
  await p.run();
  assert.equal(p.model.has('old'), false);
  assert.equal(p.model.has('recent'), true);
});

function fakeCtx({ reader, settings = {} }) {
  const db = new Database(':memory:');
  const calls = { jobs: [], mounts: [], attention: [], data: null, migrations: null };
  const store = { imapHost: '', imapPort: '993', lastRunAt: '', unreadMails: '0', unreadStreak: '0', pollEveryHours: '3', ...settings };
  const ctx = {
    db,
    log: { info() {}, warn() {} },
    settings: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
    core: { settings: { mailbox: () => ({ host: 'smtp.example.com', user: 'u', password: 'p' }) } },
    migrations: (m) => { calls.migrations = m; for (const x of m) x.up(db); },
    events: { on() {} },
    staySpokenFor() {},
    jobs: { every: (j) => calls.jobs.push(j) },
    mount: (path, router) => calls.mounts.push({ path, router }),
    attention: (a) => calls.attention.push(a),
    data: (d) => { calls.data = d; },
  };
  const t = table();
  const applied = [];
  const base = mount(ctx, {
    table: t,
    path: '/api/fake',
    attention: { key: 'fake', rank: 1, summarize: summarizeMails('Fake') },
    bootDelayMs: 1234,
    dataLabel: (n) => `${n} fake`,
    mailboxInfo: () => ({ extra: true }),
    createService: ({ intakes, mailboxConfig }) => ({
      runPass: () => readPass({
        intakes, settings: { mailbox: mailboxConfig, sender: () => 's' }, readMails: reader, skipReason: () => null, classify: () => ({ ignored: 'x' }), process: () => 'pending',
      }),
      attention: () => [],
      blockFor: (id) => ({ id }),
      applyFromBanner: (id, body) => { applied.push([id, body]); return { status: 'applied' }; },
      dismiss: () => {},
    }),
  });
  return { ctx, calls, store, base, applied };
}

const handler = (router, path, method) => router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack[0].handle;
const call = (fn, req = {}) => new Promise((resolve) => { fn(req, { json: resolve, status: () => ({ json: resolve }) }); });

test('rule 5: two passes at once share one reader call and one result', async () => {
  let reads = 0;
  const { base } = fakeCtx({ reader: async () => { reads += 1; await new Promise((r) => { setImmediate(r); }); } });
  const [a, b] = await Promise.all([base.runPass(), base.runPass()]);
  assert.equal(reads, 1);
  assert.equal(a, b);
  await base.runPass();
  assert.equal(reads, 2);
});

test('rule 6: the pass stamps lastRunAt and counts unread only after two capped passes in a row', async () => {
  const { base, store } = fakeCtx({ reader: async (cfg, h) => h.onCap({ notRead: 7, limit: 200 }) });
  await base.runPass();
  assert.deepEqual([store.unreadMails, store.unreadStreak], ['0', '1']);
  assert.ok(store.lastRunAt);
  await base.runPass();
  assert.deepEqual([store.unreadMails, store.unreadStreak], ['7', '2']);
});

test('rule 6: a pass that throws resets the unread counters and the error propagates', async () => {
  const { base, store } = fakeCtx({ reader: async () => { throw new Error('imap down'); }, settings: { unreadStreak: '3', unreadMails: '5' } });
  await assert.rejects(base.runPass(), /imap down/);
  assert.deepEqual([store.unreadMails, store.unreadStreak], ['0', '0']);
});

test('rule 6: the job ticks every 15 minutes with the plugin boot delay and waits for pollEveryHours', async () => {
  let reads = 0;
  const { calls, store } = fakeCtx({ reader: async () => { reads += 1; } });
  const [job] = calls.jobs;
  assert.deepEqual([job.name, job.intervalMs, job.bootDelayMs], ['mail-intake', 15 * 60 * 1000, 1234]);
  await job.run();
  assert.equal(reads, 1);
  await job.run();
  assert.equal(reads, 1, 'still inside the period');
  store.lastRunAt = '';
  await job.run();
  assert.equal(reads, 2);
});

test('rules 6-8: the router answers the seven routes, hands the body to apply and merges mailboxInfo', async () => {
  const { calls, applied } = fakeCtx({ reader: async () => {} });
  const { path, router } = calls.mounts[0];
  assert.equal(path, '/api/fake');
  const paths = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`).sort();
  assert.deepEqual(paths, ['get /', 'get /mailbox', 'get /reservation/:reservationId', 'post /:intakeId/apply', 'post /:intakeId/dismiss', 'post /run', 'post /test-mailbox']);
  assert.deepEqual(await call(handler(router, '/', 'get')), { items: [], unread: 0 });
  const info = await call(handler(router, '/mailbox', 'get'));
  assert.deepEqual([info.host, info.port, info.hasPassword, info.extra, info.lastRunAt], ['imap.example.com', 993, true, true, null]);
  assert.deepEqual(await call(handler(router, '/reservation/:reservationId', 'get'), { params: { reservationId: '4' } }), { intake: { id: 4 } });
  assert.deepEqual(await call(handler(router, '/:intakeId/apply', 'post'), { params: { intakeId: '3' }, body: { rent: 90 } }), { status: 'applied' });
  await call(handler(router, '/:intakeId/apply', 'post'), { params: { intakeId: '3' } });
  assert.deepEqual(applied, [[3, { rent: 90 }], [3, {}]]);
});

test('rules 6: the attention subject, the data line and the purge', async () => {
  const { calls, base } = fakeCtx({ reader: async () => {} });
  assert.deepEqual([calls.attention[0].key, calls.attention[0].rank], ['fake', 1]);
  assert.deepEqual(calls.data.describe(), []);
  base.intakes().insert(row(1));
  assert.deepEqual(calls.data.describe(), [{ label: '1 fake', count: 1 }]);
  assert.deepEqual(calls.data.tables, ['fake_intakes']);
  const before = base.intakes();
  calls.data.purge();
  assert.notEqual(base.intakes(), before);
});

test('rule 9: summarizeMails words the home line with the platform label', () => {
  const summarize = summarizeMails('Acme');
  assert.deepEqual(summarize({ items: [], unread: 340 }), { count: 1, title: 'Mails Acme non lus : 340 (afflux).', detail: 'Plafond de lecture atteint', severity: 'todo' });
  assert.equal(summarize({ items: [{}], unread: 340 }).detail, '1 mail · 340 non lus (afflux)');
  assert.equal(summarize({ items: [{}, {}] }).title, 'Mails Acme à vérifier');
  assert.equal(summarize({ items: [{}, {}] }).detail, '2 mails');
  assert.equal(summarize({ items: [], unread: 0 }), null);
});

test('rule 9: the two platform labels read as the operator knows them', () => {
  assert.equal(summarizeMails('Airbnb')({ items: [{ id: 1 }, { id: 2 }] }).title, 'Mails Airbnb à vérifier');
  assert.equal(summarizeMails('Gîtes de France')({ items: [], unread: 340 }).title, 'Mails Gîtes de France non lus : 340 (afflux).');
  assert.equal(summarizeMails('Airbnb')(null), null);
  assert.equal(summarizeMails('Airbnb')({ items: [{ id: 1 }] }).detail, '1 mail');
});

test('rule 10: unknownLogementKey refuses a key that is neither a logement nor already stored, as written', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE read_properties (id INTEGER)');
  db.exec('INSERT INTO read_properties VALUES (1), (2)');
  const ctx = { db, settings: { get: (k) => (k === 'map' ? '{"9":"x"}' : '') } };
  const check = sdk.unknownLogementKey(ctx, 'map');
  assert.equal(check('{"1":"a","9":"b"}'), null);
  assert.equal(check('{"3":"a"}'), 'Logement inconnu.');
  assert.equal(check('{"01":"a"}'), 'Logement inconnu.');
  assert.equal(check('not json'), null);
  assert.equal(check(''), null);
});
