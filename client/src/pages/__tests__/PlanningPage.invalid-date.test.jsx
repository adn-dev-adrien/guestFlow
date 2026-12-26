// specs/planning/planning-two-views.md rule 17 — a ?date= that is not a real day (31 February) is ignored like any invalid date.
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

const auth = { user: { roles: ['admin'], enabledPlugins: [] } };
const getPlanningDays = vi.fn();
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../../components/sas/ReservationSasDialog', () => ({ default: () => null }));
vi.mock('../CalendarPage', () => ({ default: () => null }));
vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getProperties: vi.fn(async () => []) } }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getPlanningDays: (...a) => getPlanningDays(...a) } }));
vi.mock('../../services/dashboardApi', () => ({ dashboardApi: { getToday: vi.fn(async () => ({ today: '2026-10-25' })) } })); // date-literal-ok: the clock is injected, nothing compares with the real today

import PlanningPage from '../PlanningPage';
import { stubWindowScroll, daysPayload } from './planningDaysFixtures';

beforeEach(() => {
  stubWindowScroll();
  getPlanningDays.mockReset().mockImplementation(async (range) => daysPayload(range));
});

test('rule 17 — ?date=2027-02-31 loads the usual window around today, not March', async () => {
  render(<MemoryRouter initialEntries={['/planning?date=2027-02-31']}><PlanningPage /></MemoryRouter>); // date-literal-ok: the invalid day under test
  await waitFor(() => expect(getPlanningDays).toHaveBeenCalled());
  expect(getPlanningDays.mock.calls.some(([r]) => r.from <= '2027-03-03' && r.to >= '2027-03-03')).toBe(false); // date-literal-ok: the invalid day's rollover
});
