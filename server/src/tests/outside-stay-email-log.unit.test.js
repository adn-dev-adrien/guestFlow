// specs/emails/outside-stay-email-log.md rules 1-11, 15 — the e-mails of no stay: recorded at each attempt, repeated failures written once, the passage fiche told, listed with the stays'
// rows for 30 days, and sent again by the owner of their kind (or refused, or unowned).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { buildModel } = require('../domains/emails/models/emailLogModel');
const mailLog = require('../domains/emails/utils/outsideStayMailLog');
const registry = require('../plugins/sdk/registry');
const { buildController } = require('../domains/emails/controllers/emailsController');
const { shimReadViews } = require('./readViewsFixture');

const DDL = `
  CREATE TABLE email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
    dayOffset INTEGER NOT NULL DEFAULT 0, sendMode TEXT NOT NULL DEFAULT 'manual', enabled INTEGER NOT NULL DEFAULT 1, anchor TEXT NOT NULL DEFAULT 'start'
  );
  CREATE TABLE email_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, templateId INTEGER, reservationId INTEGER, sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'smtp', errorMessage TEXT DEFAULT '', renderedSubject TEXT NOT NULL, renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '', occurrenceKey TEXT NOT NULL DEFAULT '', saleRef TEXT,
    kind TEXT, label TEXT, mailKey TEXT, ownerPluginId TEXT, clientLabel TEXT, placeLabel TEXT, ficheUrl TEXT
  );
  CREATE TABLE reservations (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'reservation', clientId INTEGER, propertyId INTEGER, startDate TEXT, endDate TEXT);
  CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE standalone_sales (id INTEGER PRIMARY KEY AUTOINCREMENT, soldAt TEXT NOT NULL, customerName TEXT);
`;

function fresh() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  const model = buildModel(db);
  const lines = [];
  const sales = { documentRef: (id) => `standalone:${id}`, addHistory: (id, text) => lines.push([id, text]) };
  return {
    db, model, lines, deps: { logModel: model, sales },
  };
}
const day = (db, offset) => db.prepare("SELECT date('now', ?) AS d").get(`${offset} days`).d;

const sent = (extra = {}) => ({
  kind: 'session-booking',
  label: 'Confirmation de séance',
  mailKey: 'session-booking:abc',
  ownerPluginId: 'hourly-resources',
  clientLabel: 'Marie Dupont',
  placeLabel: 'Passage du 12/12/2026',
  ficheUrl: '/passages/7',
  to: 'marie@example.test',
  subject: 'Votre séance est réservée',
  text: 'Bonjour',
  status: 'sent',
  ...extra,
});

test('rules 1, 2, 5 — a sent attempt is written with what it says about itself, and the sale\'s fiche gets its line', () => {
  const { model, lines, deps } = fresh();
  const row = mailLog.record(sent({ saleId: 7 }), deps);
  assert.equal(row.status, 'sent');
  assert.equal(row.reservationId, null);
  assert.equal(row.saleRef, 'standalone:7');
  assert.deepEqual(
    [row.kind, row.label, row.mailKey, row.clientLabel, row.placeLabel, row.ficheUrl, row.recipientEmail],
    ['session-booking', 'Confirmation de séance', 'session-booking:abc', 'Marie Dupont', 'Passage du 12/12/2026', '/passages/7', 'marie@example.test'],
  );
  assert.deepEqual(lines, [[7, 'Confirmation de séance envoyé à marie@example.test']]);
  assert.equal(model.history().rows.length, 1);
});

test('rule 4 — the same failure of the same message is written once by the automatic retries; another reason, or a success after it, is written', () => {
  const { model, lines, deps } = fresh();
  assert.ok(mailLog.record(sent({ status: 'failed', errorMessage: 'EMAIL_NOT_CONFIGURED', saleId: 7, automatic: true }), deps));
  assert.equal(mailLog.record(sent({ status: 'failed', errorMessage: 'EMAIL_NOT_CONFIGURED', saleId: 7, automatic: true }), deps), null);
  assert.ok(mailLog.record(sent({ status: 'failed', errorMessage: 'connect ETIMEDOUT', saleId: 7, automatic: true }), deps));
  assert.ok(mailLog.record(sent({ saleId: 7 }), deps));
  assert.ok(mailLog.record(sent({ status: 'failed', errorMessage: 'connect ETIMEDOUT', saleId: 7 }), deps), 'a failure after a success is news again');
  assert.deepEqual(model.history().rows.map((r) => r.status).reverse(), ['failed', 'failed', 'sent', 'failed']);
  assert.deepEqual(lines.map(([, text]) => text), [
    'Confirmation de séance : échec de l’envoi à marie@example.test',
    'Confirmation de séance : échec de l’envoi à marie@example.test',
    'Confirmation de séance envoyé à marie@example.test',
    'Confirmation de séance : échec de l’envoi à marie@example.test',
  ]);
});

test('rule 4 — an operator\'s resend that fails with the same error still writes its row and its fiche line: only automatic retries repeat themselves', () => {
  const { model, lines, deps } = fresh();
  const failed = { status: 'failed', errorMessage: 'EMAIL_NOT_CONFIGURED', saleId: 7 };
  assert.ok(mailLog.record(sent({ ...failed, automatic: true }), deps));
  assert.ok(mailLog.record(sent(failed), deps), 'a click is never swallowed');
  assert.ok(mailLog.record(sent(failed), deps));
  assert.equal(mailLog.record(sent({ ...failed, automatic: true }), deps), null, 'the retry job still repeats nothing');
  assert.equal(model.history().rows.length, 3);
  assert.equal(lines.length, 3);
});

test('rule 5 — the link e-mail of a visit writes its own success line: the record adds none, and a refusal that is no send adds none', () => {
  const { lines, deps } = fresh();
  mailLog.record(sent({ saleId: 3, history: { sent: null } }), deps);
  assert.deepEqual(lines, []);
  mailLog.record(sent({ saleId: 3, status: 'failed', errorMessage: 'ENGLISH_VERSION_MISSING', history: false }), deps);
  assert.deepEqual(lines, []);
  mailLog.record(sent({ saleId: 3, status: 'failed', errorMessage: 'boom', history: { sent: null } }), deps);
  assert.equal(lines.length, 1, 'a failure keeps its line');
});

test('rules 6, 7 — the history lists the rows of no stay with the stays\' own, newest first, each named by its label and caption; the filters still apply', () => {
  const { db, model, deps } = fresh();
  db.prepare("INSERT INTO email_templates (id, stableKey, name) VALUES (5, 'session_booking_confirmation', 'Confirmation de séance'), (6, 'arrival_reminder_7d', 'J-7')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Famille', 'Martin')").run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
  db.prepare('INSERT INTO reservations (id, clientId, propertyId, startDate, endDate) VALUES (40, 1, 1, ?, ?)').run(day(db, 5), day(db, 8));
  model.insert({
    templateId: 6, reservationId: 40, status: 'sent', renderedSubject: 'J-7', renderedBody: 'B', recipientEmail: 'martin@example.test',
  });
  mailLog.record(sent({ templateId: 5, saleId: 7 }), deps);
  mailLog.record(sent({ templateId: 5, status: 'failed', errorMessage: 'x', mailKey: 'session-booking:def' }), deps);
  const rows = model.history().rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.reservationId), [null, null, 40]);
  assert.equal(model.history({ status: 'failed' }).rows.length, 1);
  assert.deepEqual(model.history({ templateId: 5 }).rows.map((r) => r.status), ['failed', 'sent']);
  assert.deepEqual(model.history({ reservationId: 40 }).rows.map((r) => r.id), [rows[2].id], 'a stay number set → only that stay\'s rows');
  const shaped = mailLog.shape(rows[1]);
  assert.equal(shaped.label, 'Confirmation de séance');
  assert.equal(shaped.caption, 'Marie Dupont · Passage du 12/12/2026');
  assert.equal(shaped.ficheUrl, '/passages/7');
  assert.equal(mailLog.shape(rows[2]), null, 'a stay\'s row has no outsideStay block');
  assert.equal(model.history().total, 3);
});

test('rule 6 — a link e-mail written before the columns existed (saleRef, no kind) is listed through its sale and its template', () => {
  const { db, model } = fresh();
  db.prepare("INSERT INTO email_templates (id, stableKey, name) VALUES (9, 'visit_payment_request', 'Lien')").run();
  const sale = Number(db.prepare("INSERT INTO standalone_sales (soldAt, customerName) VALUES (?, 'Jean Petit')").run(`${day(db, 0)}T09:00:00.000Z`).lastInsertRowid);
  model.insert({
    templateId: 9, reservationId: null, saleRef: `standalone:${sale}`, status: 'sent', renderedSubject: 'S', renderedBody: 'B', recipientEmail: 'jean@example.test',
  });
  const [row] = model.history().rows;
  const shaped = mailLog.shape(row, { templateName: 'Lien de paiement d’un passage' });
  assert.equal(shaped.kind, 'visit-payment-request');
  assert.equal(shaped.label, 'Lien de paiement d’un passage');
  assert.match(shaped.caption, /^Jean Petit · Passage du \d{2}\/\d{2}\/\d{4}$/);
  assert.equal(shaped.resendable, true, 'the core owns this kind');
});

test('rule 15 — a row of no stay is shown and kept 30 days after it was sent, then purged; a stay\'s rows keep their own window', () => {
  const { db, model, deps } = fresh();
  const old = mailLog.record(sent({ mailKey: 'k-old' }), deps);
  const edge = mailLog.record(sent({ mailKey: 'k-edge' }), deps);
  const fresher = mailLog.record(sent({ mailKey: 'k-new' }), deps);
  // One clock: sentAt is written in UTC (datetime('now')), so « today » is SQLite's UTC day too. Left to the model, it is
  // the server's local day, a day ahead of UTC between midnight and 01:00 in Paris, and the 30th day became the 31st.
  const today = day(db, 0);
  db.prepare('UPDATE email_log SET sentAt = ? WHERE id = ?').run(`${day(db, -31)} 08:00:00`, old.id);
  db.prepare('UPDATE email_log SET sentAt = ? WHERE id = ?').run(`${day(db, -30)} 08:00:00`, edge.id);
  assert.deepEqual(model.history({ today }).rows.map((r) => r.id).sort(), [edge.id, fresher.id].sort());
  assert.equal(model.purgeRealizedStays(today), 1);
  assert.deepEqual(db.prepare('SELECT id FROM email_log ORDER BY id').all().map((r) => r.id), [edge.id, fresher.id]);
});

// ── sending again (rules 9-11) ──

function withPlugin(id, handlers, fn) {
  registry.ensure(id).resendHandlers = new Map(Object.entries(handlers));
  registry.configure({ isActive: () => true, allows: () => true });
  return Promise.resolve(fn()).finally(() => { registry.discard(id); });
}
const row = (extra = {}) => ({
  id: 1, reservationId: null, kind: 'voucher-use', mailKey: 'gift-voucher-use:4', recipientEmail: 'paul@example.test', status: 'sent', ...extra,
});

test('rule 9 — the owner of the kind sends again, to the same address, with the key of the message', async () => {
  const seen = [];
  await withPlugin('fake-owner', { 'voucher-use': async (args) => { seen.push(args); } }, async () => {
    const done = await mailLog.resend(row());
    assert.deepEqual(done, { sent: true, recipientEmail: 'paul@example.test' });
    assert.equal(seen[0].mailKey, 'gift-voucher-use:4');
    assert.equal(seen[0].to, 'paul@example.test');
  });
});

test('rule 10 — an owner that refuses says why in French; a mail that did not leave is another failure', async () => {
  await withPlugin('fake-owner', {
    'voucher-use': async () => { throw Object.assign(new Error('Ce bon n’est plus utilisable.'), { refused: true }); },
    'voucher-link': async () => { throw new Error('SMTP down'); },
  }, async () => {
    await assert.rejects(mailLog.resend(row()), (e) => e.code === 'REFUSED' && e.message === 'Ce bon n’est plus utilisable.');
    await assert.rejects(mailLog.resend(row({ kind: 'voucher-link' })), (e) => e.code === 'MAIL_FAILED');
  });
});

test('rule 11 — nobody owns the kind (plugin off or removed): « Renvoyer » is off with its reason; a stay\'s row is not for this path', async () => {
  const shaped = mailLog.shape(row({ clientLabel: 'Paul', placeLabel: 'Bon n° 1' }));
  assert.equal(shaped.resendable, false);
  assert.equal(shaped.resendBlockedReason, 'Module désactivé — renvoi impossible');
  await assert.rejects(mailLog.resend(row()), (e) => e.code === 'NO_OWNER');
  await assert.rejects(mailLog.resend(row({ reservationId: 40 })), (e) => e.code === 'NOT_OUTSIDE_STAY');
  await withPlugin('fake-owner', { 'voucher-use': async () => {} }, async () => {
    registry.configure({ isActive: () => false, allows: () => true });
    assert.equal(mailLog.shape(row()).resendable, false, 'a deactivated plugin owns nothing');
    registry.configure({ isActive: () => true, allows: () => true });
    assert.equal(mailLog.shape(row()).resendable, true);
  });
});

test('API — POST /history/:id/resend answers 404, 409 (NOT_OUTSIDE_STAY, NO_OWNER, REFUSED) and 502 (MAIL_FAILED) with a French sentence, and 200 with the address', async () => {
  const { db, model } = fresh();
  const controller = buildController({
    database: db, templatesModel: { list: () => [] }, logModel: model, settingsModel: { read: () => ({}) }, emailServiceFactory: () => ({}), manualQueueModel: {}, paymentLinksModel: {}, ledger: {}, preferences: {},
  });
  const call = async (id) => {
    const out = { status: 200, body: null };
    const res = { status(code) { out.status = code; return res; }, json(body) { out.body = body; return res; } };
    await controller.resendOutsideStay({ params: { id } }, res);
    return out;
  };
  assert.equal((await call(99)).status, 404);
  const stay = model.insert({ reservationId: 40, status: 'sent', renderedSubject: 'S', renderedBody: 'B' });
  assert.equal((await call(stay.id)).body.code, 'NOT_OUTSIDE_STAY');
  const outside = mailLog.record(sent({ kind: 'voucher-use', mailKey: 'gift-voucher-use:4' }), { logModel: model, sales: {} });
  const none = await call(outside.id);
  assert.deepEqual([none.status, none.body.code, none.body.error], [409, 'NO_OWNER', 'Module désactivé — renvoi impossible']);
  await withPlugin('fake-owner', { 'voucher-use': async () => { throw Object.assign(new Error('Le bon n’existe plus.'), { refused: true }); } }, async () => {
    const refused = await call(outside.id);
    assert.deepEqual([refused.status, refused.body.code, refused.body.error], [409, 'REFUSED', 'Le bon n’existe plus.']);
  });
  await withPlugin('fake-owner', { 'voucher-use': async () => { throw new Error('SMTP'); } }, async () => {
    assert.deepEqual([(await call(outside.id)).status, (await call(outside.id)).body.code], [502, 'MAIL_FAILED']);
  });
  await withPlugin('fake-owner', { 'voucher-use': async () => {} }, async () => {
    const ok = await call(outside.id);
    assert.deepEqual([ok.status, ok.body], [200, { sent: true, recipientEmail: 'marie@example.test' }]);
  });
});

// ── rule 24 — no e-mail of no stay is sent for a reservation ──

test('rule 24 — preview, send and queue for a reservation refuse the five templates of no stay with 409 and a French sentence', async () => {
  const { db, model } = fresh();
  db.prepare("INSERT INTO reservations (id) VALUES (40)").run();
  const rows = ['session_booking_confirmation', 'voucher_use_confirmation', 'voucher_receipt', 'voucher_payment_link', 'visit_payment_request', 'reservation_confirmation']
    .map((key, index) => ({ id: index + 1, stableKey: key, name: key }));
  const controller = buildController({
    database: db, templatesModel: { list: () => rows, findById: (id) => rows.find((r) => r.id === Number(id)) }, logModel: model, settingsModel: { read: () => ({}) }, emailServiceFactory: () => ({}), manualQueueModel: {}, paymentLinksModel: {}, ledger: {}, preferences: {},
  });
  const call = async (handler, { query, body } = {}) => {
    const out = { status: 200, body: null };
    const res = { status(code) { out.status = code; return res; }, json(payload) { out.body = payload; return res; } };
    await controller[handler]({ query, body }, res);
    return out;
  };
  for (const id of [1, 2, 3, 4, 5]) {
    for (const [handler, input] of [['preview', { query: { reservationId: 40, templateId: id } }], ['send', { body: { reservationId: 40, templateId: id } }], ['queue', { body: { reservationId: 40, templateId: id } }]]) {
      const out = await call(handler, input); // eslint-disable-line no-await-in-loop
      assert.deepEqual([handler, out.status, out.body.error, out.body.message], [handler, 409, 'TEMPLATE_NOT_FOR_STAY', 'Ce modèle ne s’envoie pas pour un séjour.']);
    }
  }
});

test('rule 24 — the stay picker of the send and compose dialogs leaves the five out; the history\'s picker and the « Modèles » list keep them', () => {
  const { buildController: buildTemplates } = require('../domains/emails/controllers/emailTemplatesController');
  const keys = ['reservation_confirmation', 'session_booking_confirmation', 'voucher_use_confirmation', 'voucher_receipt', 'voucher_payment_link', 'visit_payment_request'];
  const rows = keys.map((stableKey, index) => ({ id: index + 1, stableKey, name: stableKey, subject: 's', body: 'b', dayOffset: 0, sendMode: 'manual', enabled: 1, anchor: 'start' }));
  const controller = buildTemplates({ list: () => rows }, { read: () => ({}) }, { isLive: () => true });
  const listed = (view) => {
    let body = null;
    controller.list({ query: { view } }, { json(payload) { body = payload; } });
    return (body.groups ? body.groups.flatMap((g) => g.templates) : body).map((r) => r.stableKey);
  };
  assert.deepEqual(listed('stay-picker'), ['reservation_confirmation']);
  assert.equal(listed('picker').length, 6);
  assert.equal(listed('timeline').length, 6);
});
