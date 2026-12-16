// specs/platforms/ical-date-change-auto-approval.md rules 6-12 — an applied date change on a platform stay opens « Montants à
// mettre à jour »: listed with the platform link a plugin provides, closed by a new platform amount, by « Montants à jour »,
// or by the platform itself; and announced once by a push (platform link, else the fiche) and an e-mail.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const icalDateDriftModel = require('../domains/calendar/models/icalDateDriftModel');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const notificationServiceModule = require('../domains/emails/utils/notificationService');
const { buildController } = require('../domains/dashboard/controllers/dashboardController');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const PLUGIN = 'fake-platform';

test.afterEach(() => { registry.discard(PLUGIN); registry.reset(); });

function seed({ platform = 'Booking', start = inDays(30), end = inDays(32) } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Sierra')").run();
  const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform, sourceType, icalSyncLocked)
    VALUES ('reservation', 1, 1, ?, ?, ?, 'ical', 1)`).run(start, end, platform).lastInsertRowid);
  const drifts = icalDateDriftModel.buildModel(db);
  const change = (newStart, newEnd, { auto = true } = {}) => {
    if (auto) return drifts.applyIfFree({ reservationId: id, newStart, newEnd });
    const row = drifts.recordPending({
      reservationId: id, previousStartDate: db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id).startDate,
      previousEndDate: db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(id).endDate, newStartDate: newStart, newEndDate: newEnd,
    });
    return drifts.approve(row.id);
  };
  return { db, id, drifts, change };
}

function providePlatform(platformKey, resolve, options) {
  registry.configure({ isActive: (pid) => pid === PLUGIN, allows: () => true });
  createContext(PLUGIN, { db: null }).platformLinks.provide(platformKey, resolve, options);
}

test('rule 6: an automatic and a manual change on a platform stay both open « Montants à mettre à jour »', () => {
  const auto = seed();
  auto.change(inDays(30), inDays(33));
  assert.equal(auto.drifts.listAmountsToUpdate().length, 1);
  const manual = seed();
  manual.change(inDays(30), inDays(33), { auto: false });
  assert.equal(manual.drifts.listAmountsToUpdate().length, 1);
});

test('rule 6: a rejected drift and a direct stay open nothing', () => {
  const rejected = seed();
  const row = rejected.drifts.recordPending({ reservationId: rejected.id, previousStartDate: inDays(30), previousEndDate: inDays(32), newStartDate: inDays(30), newEndDate: inDays(33) });
  rejected.drifts.reject(row.id);
  assert.deepEqual(rejected.drifts.listAmountsToUpdate(), []);
  const direct = seed({ platform: 'direct' });
  direct.change(inDays(30), inDays(33));
  assert.deepEqual(direct.drifts.listAmountsToUpdate(), []);
});

test('rule 11: the row names the client, the logement, the old and the new dates, sorted by arrival', () => {
  const { drifts, id, change } = seed();
  change(inDays(30), inDays(33));
  const [item] = drifts.listAmountsToUpdate();
  assert.equal(item.reservationId, id);
  assert.equal(item.clientName, 'Camille Sierra');
  assert.equal(item.propertyName, 'La Granja');
  assert.deepEqual([item.previousStartDate, item.previousEndDate, item.startDate, item.endDate], [inDays(30), inDays(32), inDays(30), inDays(33)]);
  assert.equal(item.auto, true);
  assert.equal(item.platformLabel, 'Booking');
});

test('rule 7: the provider of the stay\'s platform gives the link; no provider, or null, gives none', () => {
  const none = seed();
  none.change(inDays(30), inDays(33));
  assert.equal(none.drifts.listAmountsToUpdate()[0].platformUrl, null);
  providePlatform('booking', (reservation) => `https://admin.example.test/res/${reservation.id}`);
  const some = seed();
  some.change(inDays(30), inDays(33));
  assert.equal(some.drifts.listAmountsToUpdate()[0].platformUrl, `https://admin.example.test/res/${some.id}`);
  const shifted = seed();
  shifted.db.prepare("INSERT INTO ical_date_drift_alerts (reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate, acknowledgedAt, outcome, amountsUpdatedAt) VALUES (?, ?, ?, ?, ?, datetime('now'), 'rejected', NULL)")
    .run(shifted.id, inDays(30), inDays(32), inDays(30), inDays(34));
  shifted.change(inDays(30), inDays(33));
  assert.equal(shifted.drifts.listAmountsToUpdate()[0].platformUrl, `https://admin.example.test/res/${shifted.id}`, 'the provider gets the reservation, never the drift row');
  registry.discard(PLUGIN);
  providePlatform('booking', () => null);
  const nothing = seed();
  nothing.change(inDays(30), inDays(33));
  assert.equal(nothing.drifts.listAmountsToUpdate()[0].platformUrl, null);
});

test('rule 7: a link that is not https, or a provider that fails, gives none; « Booking.com » finds the booking provider', () => {
  providePlatform('booking', () => 'javascript:alert(1)');
  const bad = seed({ platform: 'Booking.com' });
  bad.change(inDays(30), inDays(33));
  assert.equal(bad.drifts.listAmountsToUpdate()[0].platformUrl, null);
  registry.discard(PLUGIN);
  providePlatform('booking', () => { throw new Error('boom'); });
  const origError = console.error;
  console.error = () => {};
  try {
    const failing = seed();
    failing.change(inDays(30), inDays(33));
    assert.equal(failing.drifts.listAmountsToUpdate()[0].platformUrl, null);
  } finally { console.error = origError; }
});

test('rule 7: a plugin cannot take a platform key another plugin already provides', () => {
  providePlatform('booking', () => null);
  assert.throws(() => createContext('another', { db: null }).platformLinks.provide('booking', () => null), /already has a link provider/);
  registry.discard('another');
});

test('rule 8: a platform that updates its amounts itself opens nothing', () => {
  providePlatform('booking', () => null, { updatesAmountsItself: true });
  const { drifts, change } = seed();
  change(inDays(30), inDays(33));
  assert.deepEqual(drifts.listAmountsToUpdate(), []);
});

test('rule 12: « Montants à jour » closes the row; nothing open answers 0 changes', () => {
  const { drifts, id, change } = seed();
  change(inDays(30), inDays(33));
  assert.equal(drifts.markAmountsUpdated(id), 1);
  assert.deepEqual(drifts.listAmountsToUpdate(), []);
  assert.equal(drifts.markAmountsUpdated(id), 0);
});

test('rule 12: the dashboard endpoints list, close, and answer 404 when nothing is open', () => {
  const { drifts, id, change } = seed();
  change(inDays(30), inDays(33));
  const controller = buildController({ icalDateDriftModel: drifts });
  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const list = res();
  controller.amountsToUpdate({}, list);
  assert.equal(list.body.items.length, 1);
  const done = res();
  controller.markAmountsToUpdateDone({ params: { reservationId: String(id) } }, done);
  assert.deepEqual(done.body, { ok: true });
  const again = res();
  controller.markAmountsToUpdateDone({ params: { reservationId: String(id) } }, again);
  assert.equal(again.code, 404);
  const bad = res();
  controller.markAmountsToUpdateDone({ params: { reservationId: 'x' } }, bad);
  assert.equal(bad.code, 400);
});

const QUOTE = {
  totalPrice: 300, touristTaxRate: 0, touristTaxTotal: 0, discountPercent: 0, finalPrice: 300,
  depositAmount: 0, depositDueDate: null, balanceAmount: 300, balanceDueDate: null, complementAmount: 0,
};
const BLOCKS = { blocksPreviousNight: 0, blocksNextNight: 0 };
const payload = (db, id, over = {}) => {
  const r = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  return {
    propertyId: 1, clientId: 1, startDate: r.startDate, endDate: r.endDate, adults: 2, platform: 'Booking',
    platformGrossAmount: r.platformGrossAmount, platformPayoutAmount: r.platformPayoutAmount, notes: 'x', ...over,
  };
};

test('rule 12: saving a platform amount with a new value closes the row — by hand or through any save of the fiche', () => {
  const { db, id, drifts, change } = seed();
  const model = reservationsModel.create(db);
  db.prepare('UPDATE reservations SET platformGrossAmount = 400, platformPayoutAmount = 340 WHERE id = ?').run(id);
  change(inDays(30), inDays(33));
  model.updateReservation(id, payload(db, id, { notes: 'another field' }), QUOTE, BLOCKS, 1);
  assert.equal(drifts.listAmountsToUpdate().length, 1, 'saving another field does not close it');
  model.updateReservation(id, payload(db, id, { platformGrossAmount: 480 }), QUOTE, BLOCKS, 1);
  assert.deepEqual(drifts.listAmountsToUpdate(), []);
});

test('rule 12: each of the four platform amounts closes it', () => {
  ['platformGrossAmount', 'platformPayoutAmount', 'platformTouristTaxAmount', 'platformCommissionAmount'].forEach((field) => {
    const { db, id, drifts, change } = seed();
    const model = reservationsModel.create(db);
    change(inDays(30), inDays(33));
    model.updateReservation(id, payload(db, id, { [field]: 12.5 }), QUOTE, BLOCKS, 1);
    assert.deepEqual(drifts.listAmountsToUpdate(), [], field);
  });
});

test('rule 12: a second date change reopens it, and the row shows the dates from before the first open change', () => {
  const { db, id, drifts, change } = seed();
  const model = reservationsModel.create(db);
  change(inDays(30), inDays(33));
  model.updateReservation(id, payload(db, id, { platformGrossAmount: 480 }), QUOTE, BLOCKS, 1);
  assert.deepEqual(drifts.listAmountsToUpdate(), []);
  change(inDays(30), inDays(34));
  const [item] = drifts.listAmountsToUpdate();
  assert.deepEqual([item.previousEndDate, item.endDate], [inDays(33), inDays(34)]);
  change(inDays(30), inDays(35));
  const [merged] = drifts.listAmountsToUpdate();
  assert.deepEqual([drifts.listAmountsToUpdate().length, merged.previousEndDate, merged.endDate], [1, inDays(33), inDays(35)]);
});

test('rule 11-12: a cancelled stay, a past stay and a backfilled row drop out of the list', () => {
  const cancelled = seed();
  cancelled.change(inDays(30), inDays(33));
  cancelled.db.prepare("UPDATE reservations SET cancelledAt = datetime('now')").run();
  assert.deepEqual(cancelled.drifts.listAmountsToUpdate(), []);
  const past = seed();
  past.change(inDays(30), inDays(33));
  assert.deepEqual(past.drifts.listAmountsToUpdate({ today: inDays(34) }), []);
  const old = seed();
  old.db.prepare(`INSERT INTO ical_date_drift_alerts (reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate, acknowledgedAt, outcome, amountsUpdatedAt)
    VALUES (?, ?, ?, ?, ?, '2026-01-01 10:00:00', 'approved', '2026-01-01 10:00:00')`).run(old.id, inDays(30), inDays(32), inDays(30), inDays(33)); // date-literal-ok: past timestamps of an already-closed row
  assert.deepEqual(old.drifts.listAmountsToUpdate(), []);
});

function notifier({ publicUrl = 'https://gf.example.test', icalReservationEnabled = true } = {}) {
  const sent = { pushes: [], mails: [] };
  const { db, id, drifts, change } = seed();
  const service = notificationServiceModule.buildNotificationService({
    db,
    settingsModel: {
      notificationSettings: () => ({ enabled: true, icalReservationEnabled, recipientEmail: 'op@example.test', publicUrl }),
      smtpConfigured: () => true,
      decryptedSmtpSettings: () => ({}),
    },
    emailServiceFactory: () => ({ isConfigured: true, send: async (m) => { sent.mails.push(m); } }),
    pushService: { sendToPref: async (key, p) => { sent.pushes.push(p); } },
    logger: { warn: () => {} },
  });
  return { sent, service, id, drifts, change };
}

test('rule 9: the push opens the fiche without a platform link, the platform page with one', async () => {
  const noLink = notifier();
  noLink.change(inDays(30), inDays(33));
  await noLink.service.notifyIcalDateChange(noLink.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.equal(noLink.sent.pushes.length, 1);
  assert.equal(noLink.sent.pushes[0].url, `/reservations/${noLink.id}`);
  assert.match(noLink.sent.pushes[0].title, /Dates modifiées · Booking — montants à mettre à jour/);
  assert.match(noLink.sent.pushes[0].body, /Camille Sierra · La Granja/);
  assert.match(noLink.sent.pushes[0].body, /\(1 nuit de plus\)/);
  assert.match(noLink.sent.pushes[0].body, /À mettre à jour à la main dans la fiche$/);

  providePlatform('booking', () => 'https://admin.example.test/res/1', { actionLabel: 'Ouvrir la réservation et relancer la saisie' });
  const withLink = notifier();
  withLink.change(inDays(30), inDays(33));
  await withLink.service.notifyIcalDateChange(withLink.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.equal(withLink.sent.pushes[0].url, 'https://admin.example.test/res/1');
  assert.match(withLink.sent.pushes[0].body, /Ouvrir la réservation et relancer la saisie$/);
});

test('rule 9: the e-mail carries both links and says whether the change was applied automatically or approved', async () => {
  providePlatform('booking', () => 'https://admin.example.test/res/1');
  const auto = notifier();
  auto.change(inDays(30), inDays(33));
  await auto.service.notifyIcalDateChange(auto.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.equal(auto.sent.mails.length, 1);
  assert.match(auto.sent.mails[0].text, /appliquées automatiquement/);
  assert.match(auto.sent.mails[0].text, /https:\/\/admin\.example\.test\/res\/1/);
  assert.match(auto.sent.mails[0].text, new RegExp(`https://gf\\.example\\.test/reservations/${auto.id}`));
  await auto.service.notifyIcalDateChange(auto.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: false });
  assert.match(auto.sent.mails[1].text, /approuvées/);
});

test('rule 9: the e-mail follows the new iCal reservation e-mail switch; the push does not', async () => {
  const off = notifier({ icalReservationEnabled: false });
  off.change(inDays(30), inDays(33));
  const result = await off.service.notifyIcalDateChange(off.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.equal(result.skipped, 'ical_disabled');
  assert.equal(off.sent.pushes.length, 1);
  assert.equal(off.sent.mails.length, 0);
});

test('rule 8-9: a platform that updates its amounts itself is told only that the dates changed', async () => {
  providePlatform('booking', () => 'https://admin.example.test/res/1', { updatesAmountsItself: true });
  const n = notifier();
  n.change(inDays(30), inDays(33));
  await n.service.notifyIcalDateChange(n.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.equal(n.sent.pushes[0].title, 'Dates modifiées · Booking');
  assert.equal(n.sent.pushes[0].url, `/reservations/${n.id}`);
  assert.doesNotMatch(n.sent.pushes[0].body, /mettre à jour/);
});

test('rule 14: the notification never writes to the guest — one operator e-mail, to the operator\'s address', async () => {
  const n = notifier();
  n.change(inDays(30), inDays(33));
  await n.service.notifyIcalDateChange(n.id, { previousStart: inDays(30), previousEnd: inDays(32), auto: true });
  assert.deepEqual(n.sent.mails.map((m) => m.to), ['op@example.test']);
});

test('rule 9: a manual « Approuver » notifies too, with auto: false', async () => {
  const calls = [];
  const controller = buildController({
    // date-literal-ok: values of a stubbed model
    icalDateDriftModel: { approve: () => ({ ok: true, reservationId: 7, previousStart: '2027-01-01', previousEnd: '2027-01-03' }) },
    emitPluginEvent: () => {},
    notifyIcalDateChange: async (id, options) => { calls.push({ id, ...options }); },
  });
  const res = { status() { return this; }, json() { return this; } };
  controller.approveIcalDateDrift({ params: { id: '1' } }, res);
  await new Promise((resolve) => setImmediate(resolve));
  // date-literal-ok: values of a stubbed model
  assert.deepEqual(calls, [{ id: 7, previousStart: '2027-01-01', previousEnd: '2027-01-03', auto: false }]);
});

test('rule 11: the home\'s subject counts the stays, in the words of the card, and is silent when nothing is open', () => {
  const { CORE_SUMMARIES } = require('../domains/dashboard/utils/dashboardAttention');
  assert.equal(CORE_SUMMARIES['amounts-to-update']({ items: [] }), null);
  assert.deepEqual(CORE_SUMMARIES['amounts-to-update']({ items: [{}, {}] }), {
    count: 2, title: 'Montants à mettre à jour', detail: '2 séjours aux dates modifiées', severity: 'todo',
  });
});
