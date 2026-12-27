// specs/planning/dashboard-planning-scroll.md rules 26-27 — the timeline never asks for windows on its own:
// the opening asks three, then only an edge request asks one more, once per request while it is in flight.
// Replaces the E2E « scrolling past the last booked stay does not load without end ».
import { renderHook, act, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

const { getPlanningDays } = vi.hoisted(() => ({ getPlanningDays: vi.fn() }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getPlanningDays: (...args) => getPlanningDays(...args) } }));

import usePlanningTimeline from '../usePlanningTimeline';
import { daysPayload } from '../../pages/__tests__/planningDaysFixtures';

const mount = () => renderHook(() => usePlanningTimeline({
  today: '2026-10-25', contributions: [], holdAnchor: () => {}, onPluginError: () => {}, // date-literal-ok: the controller is given its own day
}));

beforeEach(() => {
  getPlanningDays.mockReset().mockImplementation(async (range) => daysPayload(range));
});

test('an empty planning asks its three opening windows and nothing more while nobody scrolls', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.phase).toBe('ready'));
  expect(getPlanningDays).toHaveBeenCalledTimes(3);
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
  expect(getPlanningDays).toHaveBeenCalledTimes(3);
});

test('a burst of edge requests while one window is in flight asks that window once', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.phase).toBe('ready'));
  getPlanningDays.mockImplementation(() => new Promise(() => {}));
  act(() => {
    expect(result.current.requestEnd()).toBe('started');
    for (let i = 0; i < 20; i += 1) expect(result.current.requestEnd()).toBe('pending');
  });
  expect(getPlanningDays).toHaveBeenCalledTimes(4);
});
