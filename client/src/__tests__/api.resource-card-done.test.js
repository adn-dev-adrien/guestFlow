// specs/resources/resource-ignition-task.md §4.3 — setPlanningResourceCardDone's wire body: a booking ignition by bookingId, a stay session with its lineId.
import { test, expect, vi, beforeEach, afterEach } from 'vitest';

let fetchMock;
let originalFetch;
beforeEach(() => {
  originalFetch = global.fetch;
  fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
  global.fetch = fetchMock;
});
afterEach(() => { global.fetch = originalFetch; });

const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body);

test('a booking ignition posts { bookingId, done, kind }', async () => {
  const api = (await import('../services/calendarApi')).calendarApi;
  await api.setPlanningResourceCardDone({ bookingId: 12, done: true, kind: 'ignition' });
  expect(sent()).toEqual({ bookingId: 12, done: true, kind: 'ignition' });
});

test('a stay session posts its lineId', async () => {
  const api = (await import('../services/calendarApi')).calendarApi;
  // date-literal-ok: payload shape only
  await api.setPlanningResourceCardDone({ reservationId: 7, resourceId: 2, lineId: 41, date: '2026-10-10', start: '15:00', done: true }); // date-literal-ok: payload shape only
  expect(sent()).toEqual({ reservationId: 7, resourceId: 2, lineId: 41, date: '2026-10-10', start: '15:00', done: true }); // date-literal-ok: payload shape only
});
