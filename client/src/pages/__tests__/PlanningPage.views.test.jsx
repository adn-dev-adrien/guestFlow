// specs/planning/planning-two-views.md rules 1, 2, 3, 4, 14 — one page, two views behind one address; reception sees « À faire » only;
// a `?logement=` that no longer exists reads « Tous les logements ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

const auth = { user: { roles: ['admin'], enabledPlugins: [] } };
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../../components/sas/ReservationSasDialog', () => ({ default: () => null }));
vi.mock('../CalendarPage', () => ({ default: ({ bar, propertyId }) => <div data-testid="occupation" data-property={String(propertyId)}>{bar.tabs}{bar.filter}</div> }));
vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getProperties: vi.fn(async () => [{ id: 2, name: 'La Granja' }]) } }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getPlanningDays: vi.fn(async (range) => (await import('./planningDaysFixtures')).daysPayload(range)) } }));
vi.mock('../../services/dashboardApi', () => ({ dashboardApi: { getToday: vi.fn(async () => ({ today: '2026-10-25' })) } })); // date-literal-ok: the clock is injected, nothing compares with the real today

import PlanningPage from '../PlanningPage';
import { stubWindowScroll } from './planningDaysFixtures';

beforeEach(() => { stubWindowScroll(); auth.user = { roles: ['admin'], enabledPlugins: [] }; });

const mount = (entry) => render(<MemoryRouter initialEntries={[entry]}><PlanningPage /></MemoryRouter>);

test('rule 1 — the two views are tabs of one page; « À faire » is the default', async () => {
  mount('/planning');
  expect(await screen.findByRole('tab', { name: 'À faire' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Occupation' })).toHaveAttribute('aria-selected', 'false');
  expect(screen.queryByTestId('occupation')).toBeNull();
});

test('rule 2 — ?vue=occupation draws the calendar, with the property of ?logement=', async () => {
  mount('/planning?vue=occupation&logement=2');
  const view = await screen.findByTestId('occupation');
  expect(view).toHaveAttribute('data-property', '2');
  expect(screen.getByRole('tab', { name: 'Occupation' })).toHaveAttribute('aria-selected', 'true');
});

test('rule 4 — a ?logement= of a property that no longer exists reads « Tous les logements »', async () => {
  mount('/planning?vue=occupation&logement=99');
  expect(await screen.findByTestId('occupation')).toHaveAttribute('data-property', 'null');
  expect(screen.getByRole('button', { name: 'Logement : Tous les logements' })).toBeInTheDocument();
});

test('the reception has no tabs and always reads « À faire »', async () => {
  auth.user = { roles: ['reception'], enabledPlugins: [] };
  mount('/planning?vue=occupation');
  await screen.findByRole('button', { name: "Aujourd'hui" });
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByTestId('occupation')).toBeNull();
});

test('rule 14 — an empty today says so with the empty state', async () => {
  mount('/planning');
  expect((await screen.findAllByText("Rien de prévu aujourd'hui")).length).toBeGreaterThan(0);
});
