// specs/planning/planning-two-views.md rules 4, 6, 8, 21 — the day of ?date= is forgotten on a tab switch, and a failed load of the
// properties is shown (not read as « no property »).
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

const auth = { user: { roles: ['admin'], enabledPlugins: [] } };
const getProperties = vi.fn();
const getPlanningDays = vi.fn();
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../../components/sas/ReservationSasDialog', () => ({ default: () => null }));
vi.mock('../CalendarPage', () => ({ default: ({ bar }) => <div data-testid="occupation">{bar.tabs}</div> }));
vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getProperties: (...a) => getProperties(...a) } }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getPlanningDays: (...a) => getPlanningDays(...a) } }));
vi.mock('../../services/dashboardApi', () => ({ dashboardApi: { getToday: vi.fn(async () => ({ today: '2026-10-25' })) } })); // date-literal-ok: the clock is injected, nothing compares with the real today

import PlanningPage from '../PlanningPage';
import { stubWindowScroll, daysPayload } from './planningDaysFixtures';

beforeEach(() => {
  stubWindowScroll();
  getProperties.mockReset().mockResolvedValue([{ id: 2, name: 'La Granja' }]);
  getPlanningDays.mockReset().mockImplementation(async (range) => daysPayload(range));
});

const mount = (entry) => render(<MemoryRouter initialEntries={[entry]}><PlanningPage /></MemoryRouter>);

test('a day asked by ?date= is not kept after a round trip through « Occupation »', async () => {
  mount('/planning?date=2026-03-01');
  await waitFor(() => expect(getPlanningDays.mock.calls.some(([r]) => r.from <= '2026-03-01' && r.to >= '2026-03-01')).toBe(true)); // date-literal-ok: the clock is injected, nothing compares with the real today
  fireEvent.click(await screen.findByRole('tab', { name: 'Occupation' }));
  await screen.findByTestId('occupation');
  getPlanningDays.mockClear();
  fireEvent.click(screen.getByRole('tab', { name: 'À faire' }));
  await waitFor(() => expect(getPlanningDays).toHaveBeenCalled());
  expect(getPlanningDays.mock.calls.some(([r]) => r.from <= '2026-03-01' && r.to >= '2026-03-01')).toBe(false); // date-literal-ok: the clock is injected, nothing compares with the real today
});

test('rule 21 — switching to « Occupation » scrolls to the top, out from under the sticky bar', async () => {
  const scrollTo = stubWindowScroll();
  mount('/planning');
  fireEvent.click(await screen.findByRole('tab', { name: 'Occupation' }));
  await screen.findByTestId('occupation');
  expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
});

test('a failed load of the properties says so, with a retry', async () => {
  getProperties.mockRejectedValueOnce(new Error('down'));
  mount('/planning');
  expect(await screen.findByText('Impossible de charger les logements.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(screen.queryByText('Impossible de charger les logements.')).toBeNull());
});
