// specs/resources/outside-booking-fiche-page.md rules 15-16 — the state of an outside visit's mini SAS on every booking payload: `arrivalSasDone` for everyone, `arrivalSasLock`
// (`null | 'done' | 'past' | 'future'`) on the reception's payload only, `actions.arrive` gone (`actions.noShow` kept), the reception's commit refused outside the stay SAS's day window (403,
// `SAS_LOCKED`) and the administrator's allowed on any day.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY, NEXT_DAY } = f;
const day = (iso) => `${iso}T12:00:00Z`;

test('rule 16 — every booking payload (one booking, a list, the planning events) carries arrivalSasDone and no actions.arrive; actions.noShow stays', () => {
  f.setNow(day(DAY));
  const id = f.book();
  const one = f.callHourly('getOne', { id }).body;
  assert.equal(one.arrivalSasDone, false);
  assert.deepEqual(Object.keys(one.actions), ['noShow']);
  assert.equal(one.actions.noShow, true);
  const listed = f.callHourly('list', { query: { resourceId: String(one.resourceId), date: DAY } }).body.find((b) => b.id === id);
  assert.equal(listed.arrivalSasDone, false);
  assert.ok(!('arrive' in listed.actions));
  const events = f.callHourly('planningEvents', { query: { from: DAY, to: DAY } }).body.find((b) => b.id === id);
  assert.equal(events.arrivalSasDone, false);
  assert.ok(!('arrive' in events.actions));
});

test('rule 15 — the administrator\'s payload carries no arrivalSasLock, whatever the day; the reception\'s carries future / null / past by the stay SAS\'s window', () => {
  const id = f.book();
  f.setNow(day(DAY));
  assert.ok(!('arrivalSasLock' in f.callHourly('getOne', { id }).body), 'an admin payload is never locked');
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.arrivalSasLock, null, 'inside the day window');
  f.setNow(`${DAY}T00:00:00Z`);
  f.setNow(new Date(new Date(`${DAY}T00:00:00+01:00`).getTime() - 60000).toISOString());
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.arrivalSasLock, 'future');
  f.setNow(`${NEXT_DAY}T10:00:00Z`);
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.arrivalSasLock, 'past');
  assert.ok(!('arrivalSasLock' in f.callHourly('getOne', { id }).body));
});

test('rule 15 — a done visit is locked for the reception (`done` wins over the date) and its payload says arrivalSasDone; the reception planning projection keeps both fields', async () => {
  f.setNow(day(DAY));
  const id = f.book();
  assert.equal((await f.call('commit', { id, body: {}, user: f.RECEPTION })).code, 200);
  const payload = f.callHourly('getOne', { id, user: f.RECEPTION }).body;
  assert.equal(payload.arrivalSasDone, true);
  assert.equal(payload.arrivalSasLock, 'done');
  const projected = f.callHourly('planningEvents', { query: { from: DAY, to: DAY }, user: f.RECEPTION }).body.find((b) => b.id === id);
  assert.equal(projected.arrivalSasDone, true);
  assert.equal(projected.arrivalSasLock, 'done');
  assert.ok(!('totalPrice' in projected), 'the reception projection still carries no finance');
  assert.equal(f.callHourly('getOne', { id }).body.arrivalSasDone, true);
});

test('rule 15 — a client marked absent closes the mini SAS for the reception (`done`)', async () => {
  f.setNow(day(DAY));
  const id = f.book();
  assert.equal((await f.call('noShow', { id })).code, 200);
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.arrivalSasLock, 'done');
});

test('rule 15 — the reception\'s commit is refused outside the window (403 SAS_LOCKED with the reason), the administrator\'s commit is allowed on any day', async () => {
  const id = f.book();
  f.setNow(`${NEXT_DAY}T10:00:00Z`);
  const refused = await f.call('commit', { id, body: {}, user: f.RECEPTION });
  assert.deepEqual([refused.code, refused.body.code, refused.body.reason], [403, 'SAS_LOCKED', 'past']);
  const admin = await f.call('commit', { id, body: {} });
  assert.equal(admin.code, 200, 'the administrator arrives the guest the day after');
  const noMoreNotToday = await f.call('commit', { id, body: {} });
  assert.notEqual(noMoreNotToday.body && noMoreNotToday.body.code, 'ARRIVAL_NOT_TODAY', 'ARRIVAL_NOT_TODAY no longer exists');
});

test('rule 15 — the reception cannot reopen a done visit even on its day (403 SAS_LOCKED, done)', async () => {
  f.setNow(day(DAY));
  const id = f.book();
  assert.equal((await f.call('commit', { id, body: {}, user: f.RECEPTION })).code, 200);
  const again = await f.call('commit', { id, body: {}, user: f.RECEPTION });
  assert.deepEqual([again.code, again.body.code, again.body.reason], [403, 'SAS_LOCKED', 'done']);
});
