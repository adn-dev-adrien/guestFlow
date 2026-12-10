// specs/guest-app/guest-app-bath-session-access.md rule 13 (failure display, amended 2026-12-09) — a failed key of an outside bath session is named
// on the home and in the admin push by its resource, first name and start, links to its fiche /passages/<id>, and exists follows the live session.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, addUser, fakePush, silent } = require('./gateKeysFixtures');
const { describeSession } = require('../keys');
const { receiveResults, dashboardAlerts } = require('../results');

const NOW = new Date('2026-10-05T10:00:00.000Z'); // date-literal-ok: the suite hands its own clock, never the real today
const session = { bookingId: 7, resourceName: 'Bain nordique', firstName: 'Marie', date: '2026-10-07', start: '19:00', end: '21:00' }; // date-literal-ok: the suite hands its own clock, never the real today
const live = () => new Map([['session-7', describeSession(session)]]);

async function fileFailure(action = 'create') {
  const { db, model } = freshDb();
  addUser(db, { id: 1, roles: ['admin'] });
  const push = fakePush();
  await receiveResults({ model, pushService: push, logger: silent, now: NOW, sessionKeys: live }, { results: [{ reservationId: 'session-7', action, ok: false, error: 'disabled' }] });
  return { model, push };
}

test('rule 13: a failed session key is named « resource · first name · day hour », links to /passages/<id>, and exists while the session lives', async () => {
  const { model } = await fileFailure();
  const [failure] = dashboardAlerts({ model, now: NOW, sessionKeys: live }).failures;
  assert.equal(failure.name, 'Bain nordique · Marie · 07/10 19 h');
  assert.equal(failure.to, '/passages/7');
  assert.equal(failure.exists, true);
  assert.equal(failure.reservationId, 'session-7');
});

test('rule 13: the session is gone (cancelled): the line is drawn without link target liveness, the name unchanged', async () => {
  const { model } = await fileFailure('revoke');
  const [failure] = dashboardAlerts({ model, now: NOW, sessionKeys: () => new Map() }).failures;
  assert.equal(failure.exists, false);
  assert.equal(failure.name, 'Bain nordique · Marie · 07/10 19 h');
  assert.equal(failure.title, 'Clé portail non révoquée');
});

test('rule 13: the admin push on the first failure names the session the same way', async () => {
  const { push } = await fileFailure();
  assert.match(push.calls[0].payload.body, /^Bain nordique · Marie · 07\/10 19 h — /);
});

test('rule 13 (hour wording): a morning session reads « 9 h », never « 09 h »', async () => {
  const { db, model } = freshDb();
  addUser(db, { id: 1, roles: ['admin'] });
  const morning = () => new Map([['session-7', describeSession({ ...session, start: '09:00', end: '10:00' })]]);
  await receiveResults({ model, pushService: fakePush(), logger: silent, now: NOW, sessionKeys: morning }, { results: [{ reservationId: 'session-7', action: 'create', ok: false, error: 'disabled' }] });
  const [failure] = dashboardAlerts({ model, now: NOW, sessionKeys: morning }).failures;
  assert.equal(failure.name, 'Bain nordique · Marie · 07/10 9 h');
});
