import { vi } from 'vitest';
/**
 * Dashboard — DS phase-5 sweep (specs/design-system/ds-sweep-planning.md §7):
 *  - (the KPI tiles left the home on 2026-10-19 — specs/planning/shell-and-home-day-first.md rule 2, covered
 *    by Dashboard.day-first.test.jsx);
 *  - a rejected loader surfaces the retryable ErrorAlert (the page used to swallow fetch errors
 *    with `loading` stuck on a bare LinearProgress);
 *  - the initial load shows the shared LoadingState.
 * Self-contained alert widgets + the cumulative calendar are stubbed out — each has its own suite.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn(() => new Promise(() => {})), getAttention: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

// specs/sas/reception-role-checkin-only.md — Dashboard branches on the current user's roles. Mock the
// auth hook (mutable so a test can flip to a reception-only session).
const { mockAuth, navigateSpy } = vi.hoisted(() => ({
  mockAuth: { user: { roles: ['admin'] } },
  navigateSpy: vi.fn(),
}));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => navigateSpy };
});

// The cumulative calendar has its own suite.
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => <div>CUMULATIVE_CALENDAR</div> }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { localIsoToday } from '../../utils/isoDay';
import { dayLists as serverDay } from './dashboardFixtures';

// The stay's detail is folded behind a summary row (specs/planning/dashboard-day-strip-and-key-figures.md rule 1).
const openFolds = () => screen.getAllByRole('button', { name: /^(Lits|Options|Note)/i }).forEach((b) => fireEvent.click(b));

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}><DialogProvider>
        <Dashboard />
      </DialogProvider></ThemeProvider>
    </MemoryRouter>,
  );
}

// What GET /api/planning/today answers (specs/planning/dashboard-planning-scroll.md rule 1).
const dayLists = (lists = {}) => serverDay({ today: localIsoToday(), ...lists });

beforeEach(() => {
  mockAuth.user = { roles: ['admin'] };
  navigateSpy.mockReset();
  calendarApi.getPlanningToday.mockReset().mockResolvedValue(dayLists());
  dashboardApi.getAttention.mockReset().mockResolvedValue({ pinned: [], items: [], total: 0 });
});

test('a rejected loader shows the retryable ErrorAlert instead of a stuck page', async () => {
  calendarApi.getPlanningToday.mockRejectedValue(new Error('boom'));
  renderPage();
  expect(await screen.findByText('Impossible de charger le tableau de bord.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  // The day lists are not rendered in the error state.
  expect(screen.queryByText('Événements à venir')).not.toBeInTheDocument();
});

test('the initial load shows the shared LoadingState (aria-busy)', async () => {
  let resolveList;
  calendarApi.getPlanningToday.mockReturnValue(new Promise((resolve) => { resolveList = resolve; }));
  renderPage();
  expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
  resolveList(dayLists());
  await screen.findByText('Événements à venir');
});

// specs/planning/dashboard-collection-alert.md §3 — the « Paiements » cell must only go red on money to
// collect at the door. A platform booking waiting for its post-stay payout used to be red daily.
describe('« Paiements » column (specs/planning/dashboard-collection-alert.md)', () => {
  const today = localIsoToday();
  const base = {
    id: 7, startDate: today, endDate: '2099-12-31', checkInTime: '16:00',
    firstName: 'Luc', lastName: 'Martin', propertyName: 'Gîte du Lac',
    cautionAmount: 0, options: [], resources: [],
    doubleBeds: 1, singleBeds: 0, babyBeds: 0,
  };

  function mountArrival(operationalCollection) {
    calendarApi.getPlanningToday.mockReset().mockResolvedValue(dayLists({ arrivals: [{ ...base, operationalCollection }] }));
    return renderPage();
  }

  test('a platform booking awaiting its payout shows no red and explains why', async () => {
    mountArrival({
      arrival: { alert: false, settled: false, amountDue: 0, deferred: false, parts: [{ key: 'balance', label: 'Solde', state: 'pending' }] },
      departure: { alert: false, settled: false, amountDue: 0, deferred: false, parts: [] },
      platformSettled: true,
      platform: 'Airbnb',
    });
    await screen.findByText('Luc Martin');
    const detail = await screen.findByText('Solde dû');
    expect(detail).toBeInTheDocument();
    expect(screen.getByText('Réglé par la plateforme')).toBeInTheDocument();
    expect(screen.queryByText(/Complément à encaisser/)).not.toBeInTheDocument();
  });

  test('an unpaid arrival complement shows the red amount to collect', async () => {
    mountArrival({
      arrival: {
        alert: true, settled: false, amountDue: 45, deferred: false,
        parts: [{ key: 'balance', label: 'Solde', state: 'pending' }, { key: 'complement', label: 'Complément', state: 'pending' }],
      },
      departure: { alert: true, settled: false, amountDue: 45, deferred: false, parts: [] },
      platformSettled: true,
      platform: 'Airbnb',
    });
    await screen.findByText('Luc Martin');
    expect(await screen.findByText(/Complément à encaisser/)).toBeInTheDocument();
    expect(screen.getByText('Solde dû · Complément dû')).toBeInTheDocument();
  });

  // specs/design-system/ds-components.md rule 25 — « Lit bébé ×1 », accent and multiplication sign included.
  test('a baby bed reads « Lit bébé ×1 »', async () => {
    calendarApi.getPlanningToday.mockReset().mockResolvedValue(dayLists({ arrivals: [{ ...base, babyBeds: 1 }] }));
    renderPage();
    await screen.findByText('Luc Martin');
    openFolds();
    expect((await screen.findAllByText(/1 double, 1 bébé/)).length).toBeGreaterThan(0);
  });

  test('a fully settled reservation shows the plain green OK', async () => {
    mountArrival({
      arrival: { alert: false, settled: true, amountDue: 0, deferred: false, parts: [{ key: 'balance', label: 'Solde', state: 'ok' }] },
      departure: { alert: false, settled: true, amountDue: 0, deferred: false, parts: [] },
      platformSettled: false,
      platform: null,
    });
    await screen.findByText('Luc Martin');
    expect(await screen.findByText('OK')).toBeInTheDocument();
    expect(screen.queryByText('Solde OK')).not.toBeInTheDocument();
    expect(screen.queryByText('Réglé par la plateforme')).not.toBeInTheDocument();
  });
});

describe('reception-only home (specs/sas/reception-role-checkin-only.md §3.3)', () => {
  const today = localIsoToday();
  const arrival = {
    id: 42, startDate: today, endDate: '2099-12-31', checkInTime: '16:00',
    firstName: 'Marie', lastName: 'Durand', propertyName: 'Gîte du Lac',
    cautionAmount: 300, cautionReceived: 0, options: [], resources: [],
    doubleBeds: 1, singleBeds: 0, babyBeds: 0,
  };

  beforeEach(() => {
    mockAuth.user = { roles: ['reception'], enabledPlugins: ['sas'] };
    calendarApi.getPlanningToday.mockReset().mockResolvedValue(dayLists({ arrivals: [arrival] }));
  });

  test('shows the day\'s events but drops the attention subjects, the payments and the month calendar', async () => {
    renderPage();
    await screen.findByText('Marie Durand');
    // The caution stays (door money the reception collects).
    expect(screen.getByText(/Caution à percevoir/)).toBeInTheDocument();
    // Finance + admin chrome are gone — no « À traiter », not even a call for it.
    expect(screen.queryByText('À traiter')).not.toBeInTheDocument();
    expect(dashboardApi.getAttention).not.toHaveBeenCalled();
    expect(screen.queryByText(/Complément à encaisser|Solde dû/)).not.toBeInTheDocument();
    expect(screen.queryByText('CUMULATIVE_CALENDAR')).not.toBeInTheDocument();
  });

  test('touching an arrival tile does nothing: the reception\'s only door is the SAS button (specs/planning/dashboard-events-fiche-and-sas.md rule 7)', async () => {
    renderPage();
    const nameCell = await screen.findByText('Marie Durand');
    const tile = nameCell.closest('[data-testid="day-event-tile"]');
    tile.click();
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(tile).not.toHaveAttribute('role', 'button');
  });

  test('without the SAS (outside the plan, failed) a tile leads nowhere, and the notice says so', async () => {
    mockAuth.user = { roles: ['reception'], enabledPlugins: [] };
    renderPage();
    const nameCell = await screen.findByText('Marie Durand');
    nameCell.closest('[data-testid="day-event-tile"]').click();
    expect(navigateSpy).not.toHaveBeenCalledWith('/planning?sas=arrival&reservationId=42');
    expect(screen.getByText('Arrivées et départs guidés indisponibles pour le moment.')).toBeInTheDocument();
  });
});

test('rule 4 — the one list shows departures before arrivals at the same moment, in the order the server sent (issue #427)', async () => {
  // specs/planning/dashboard-upcoming-events.md rule 4 — the client renders the server's order; the departures come first on a day with no bath.
  const stay = { id: 1, startDate: localIsoToday(), endDate: localIsoToday(), firstName: 'Anne', lastName: 'Départ', propertyName: 'Gîte', options: [], resources: [], cautionAmount: 0 };
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ departures: [stay], arrivals: [{ ...stay, id: 2, firstName: 'Bob', lastName: 'Arrivée' }] }));
  renderPage();
  const departure = await screen.findByText('Anne Départ');
  const arrival = await screen.findByText('Bob Arrivée');
  expect(departure.compareDocumentPosition(arrival) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
