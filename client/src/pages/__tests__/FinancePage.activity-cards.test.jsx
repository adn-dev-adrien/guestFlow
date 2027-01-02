// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 6, 10-12 — the Suivi financier renders what the server wrote: the caisse interne under the CA and as a tile
// that opens its table (a line per movement, a refund negative, the footnote), the plugins' cards after the logements, « Tout le domaine » as the first card's label,
// and — a plugin card selected — its measure in the hero, its own tiles, and none of the cards that only mean something for the logements.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getFinanceDashboard: vi.fn(),
    getFinanceDashboardDetail: vi.fn(),
    getIncomingPayments: vi.fn(),
    getVatFranchise: vi.fn(),
  },
}));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../components/BookingPaceCard', () => ({ __esModule: true, default: () => <div data-testid="booking-pace" /> }));
vi.mock('../../components/FinanceDataChecksCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/StandaloneSalesTodayCard', () => ({ __esModule: true, default: () => null }));

import { financeApi } from '../../services/financeApi';
import DialogProvider from '../../components/DialogProvider';
import FinancePage from '../FinancePage';
import { DASHBOARD } from './financePageFixtures';

const BATH = 'activity:hourly-resources:bath-3';
const ACTIVITY_CARD = { id: BATH, pluginId: 'hourly-resources', name: 'Bain nordique', order: 10, caption: '34 % occupé · 52 €/h', revenue: 3640 };
const WITH_CASH = {
  ...DASHBOARD,
  allLabel: 'Tout le domaine',
  activities: [ACTIVITY_CARD],
  hero: { ...DASHBOARD.hero, internalCash: 1860 },
  tiles: { ...DASHBOARD.tiles, internalCash: { amount: 1860, previous: 1240, change: 50 } },
};
const AS_ACTIVITY = {
  ...WITH_CASH,
  scopeKind: 'activity',
  activityId: BATH,
  hero: {
    ...WITH_CASH.hero, revenue: 3640, revenueHt: 3033.33, stays: 0, internalCash: 310,
    activity: {
      name: 'Bain nordique', units: { value: 58, label: 'séances' }, volume: { value: 96, unit: 'h', label: 'heures' },
      occupancy: { rate: 0.34, sold: 96, sellable: 282, unit: 'h' }, pricePerUnit: { amount: 52, unit: 'h' }, notes: ['dont 41 h pendant des séjours, comptées dans les logements'],
    },
  },
  tiles: {
    collected: { amount: 3300, shareOfRevenue: 0.9 },
    toCollect: { amount: 140, payments: 2, nextDate: null, nextDateLabel: null, late: { amount: 0, payments: 0 } },
    internalCash: { amount: 310, previous: null, change: null },
    units: { count: 58, label: 'séances' },
  },
  insights: [],
  occupancy: [],
  occupancyAll: null,
  cashProjection: null,
};
const CASH_DETAIL = {
  rows: [
    // date-literal-ok: a server payload the component renders as given; nothing compares it with today
    { reservationId: 1058, date: '2026-07-12', dateLabel: '12 juil. 2026', refLabel: 'Résa 1058', clientName: 'Marie Martin', propertyName: 'Tente', link: '/reservations/1058', nature: 'Remboursement depuis la caisse', amount: -45 },
    // date-literal-ok: a server payload the component renders as given; nothing compares it with today
    { reservationId: 1061, date: '2026-07-18', dateLabel: '18 juil. 2026', refLabel: 'Résa 1061', clientName: 'Jean Dupont', propertyName: 'Gîte', link: '/reservations/1061', nature: 'Complément d’arrivée', amount: 210 },
  ],
  total: 165,
};

function renderPage(path = '/finance') {
  return render(
    <DialogProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance" element={<FinancePage />} />
          <Route path="/reservations/:id" element={<div>Fiche ouverte</div>} />
        </Routes>
      </MemoryRouter>
    </DialogProvider>,
  );
}

beforeEach(() => {
  financeApi.getVatFranchise.mockReset().mockResolvedValue(null);
  financeApi.getFinanceDashboard.mockReset().mockImplementation(async (params) => (String(params.propertyId).startsWith('activity:') ? AS_ACTIVITY : WITH_CASH));
  financeApi.getFinanceDashboardDetail.mockReset().mockResolvedValue(CASH_DETAIL);
});

test('rule 6 — the caisse is written under the CA, apart, and the tile carries its figure and its N-1', async () => {
  renderPage();
  const line = await screen.findByTestId('hero-internal-cash');
  expect(line).toHaveTextContent(/\+\s?1\s?860\s?€ en caisse interne, hors compta/);
  const tile = screen.getByRole('button', { name: 'Caisse interne : afficher le détail' });
  expect(within(tile).getByText(/1\s?860\s?€/)).toBeInTheDocument();
  expect(within(tile).getByText('hors compta')).toBeInTheDocument();
});

test('rule 6 — no caisse movement: no line under the CA, the tile still reads 0 €', async () => {
  financeApi.getFinanceDashboard.mockResolvedValue({ ...WITH_CASH, hero: { ...WITH_CASH.hero, internalCash: 0 }, tiles: { ...WITH_CASH.tiles, internalCash: { amount: 0, previous: null, change: null } } });
  renderPage();
  const tile = await screen.findByRole('button', { name: 'Caisse interne : afficher le détail' });
  expect(within(tile).getByText(/0\s?€/)).toBeInTheDocument();
  expect(screen.queryByTestId('hero-internal-cash')).not.toBeInTheDocument();
});

test('rule 6 — the tile opens the table of the server: a line per movement, a refund negative, the footnote, a line opens the fiche', async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'Caisse interne : afficher le détail' }));
  const panel = await screen.findByRole('region', { name: 'Caisse interne' });
  expect(financeApi.getFinanceDashboardDetail).toHaveBeenCalledWith('internalCash', expect.objectContaining({ propertyId: '' }));
  expect(await within(panel).findByText('Remboursement depuis la caisse')).toBeInTheDocument();
  expect(within(panel).getByText(/Complément d’arrivée/)).toBeInTheDocument();
  expect(within(panel).getByText(/Ces sommes ne sont ni dans le CA, ni dans « Déjà payé », ni dans l'export comptable\./)).toBeInTheDocument();
  await user.click(within(panel).getByText('Remboursement depuis la caisse'));
  expect(await screen.findByText('Fiche ouverte')).toBeInTheDocument();
});

test('rule 6 — an empty table says so', async () => {
  financeApi.getFinanceDashboardDetail.mockResolvedValue({ rows: [], total: 0 });
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'Caisse interne : afficher le détail' }));
  expect(await screen.findByText('Aucun mouvement en caisse sur la période.')).toBeInTheDocument();
});

test('rules 10-11 — the strip shows « Tout le domaine » first, the logements, then the plugin card with the server\'s revenue and caption', async () => {
  renderPage();
  const strip = await screen.findByRole('radiogroup', { name: 'Logement' });
  const cards = within(strip).getAllByRole('radio').map((card) => card.textContent);
  expect(cards).toHaveLength(4);
  expect(cards[0]).toMatch(/^Tout le domaine/);
  expect(cards[3]).toMatch(/Bain nordique.*3\s?640\s?€.*34 % occupé · 52 €\/h/);
});

test('rule 11 — without any plugin card the label stays « Tous les logements »', async () => {
  financeApi.getFinanceDashboard.mockResolvedValue(DASHBOARD);
  renderPage();
  expect(await screen.findByRole('radio', { name: /^Tous les logements/ })).toBeInTheDocument();
  expect(screen.queryByText(/Tout le domaine/)).not.toBeInTheDocument();
});

test('mobile-dashboard-exercise-cash rule 21 — the cash card names last year by its exercise', async () => {
  const { cashProjection } = DASHBOARD;
  financeApi.getFinanceDashboard.mockResolvedValue({
    ...WITH_CASH, cashProjection: { ...cashProjection, daily: cashProjection.daily.map((d) => ({ ...d, previous: 100, previousChange: null })) },
  });
  renderPage();
  expect(await screen.findByText('2025, encaissé cumulé')).toBeInTheDocument();
});

test('finance-dashboard-redesign rule 9 — the hero draws no curve above the exercise cash card, and keeps it without one', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByTestId('cash-projection-card');
  const hero = () => within(screen.getByRole('region', { name: "Chiffre d'affaires" }));
  expect(hero().queryByText('Cumulé')).not.toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: /Bain nordique/ }));
  await screen.findByText('58 · 96 h');
  expect(hero().getByText('Cumulé')).toBeInTheDocument();
});

test('rule 12 — a plugin card selected: its measure and notes in the hero, its own tiles, and the logement-only cards gone', async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /Bain nordique/ }));
  expect(await screen.findByText('58 · 96 h')).toBeInTheDocument();
  expect(screen.getByText('séances · heures')).toBeInTheDocument();
  expect(screen.getByText(/^34\s%\s·\s52\s€\/h$/)).toBeInTheDocument();
  expect(screen.getByText('dont 41 h pendant des séjours, comptées dans les logements')).toBeInTheDocument();
  expect(financeApi.getFinanceDashboard).toHaveBeenLastCalledWith(expect.objectContaining({ propertyId: BATH }));
  expect(screen.getByRole('button', { name: 'Séances : afficher le détail' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Séjours : afficher/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Taux d'occupation")).not.toBeInTheDocument();
  expect(screen.queryByTestId('booking-pace')).not.toBeInTheDocument();
  expect(screen.queryByTestId('cash-projection-card')).not.toBeInTheDocument();
  expect(screen.getByText('Revenu par mois')).toBeInTheDocument();
  expect(screen.queryByText(/net de commissions/)).not.toBeInTheDocument();
});

test('rule 12 — the booking pace is asked for the logements only, never for a plugin card', async () => {
  renderPage(`/finance?logement=${encodeURIComponent(BATH)}`);
  await screen.findByRole('button', { name: 'Séances : afficher le détail' });
  expect(screen.queryByTestId('booking-pace')).not.toBeInTheDocument();
});

// Review of 2026-12-07 — switching scope with a tile open: the detail answers for the new scope before the dashboard does. The panel waits for both
// to agree (never a domain table drawn from a plugin card's rows), and a tile the new scope does not have closes.
test('rule 12 — a plugin card selected with a tile open: no table drawn in the wrong shape, a logement-only tile closes', async () => {
  let release;
  const slowActivity = new Promise((resolve) => { release = () => resolve(AS_ACTIVITY); });
  financeApi.getFinanceDashboard.mockImplementation((params) => (String(params.propertyId).startsWith('activity:') ? slowActivity : Promise.resolve(WITH_CASH)));
  financeApi.getFinanceDashboardDetail.mockImplementation(async (tile, params) => (String(params.propertyId).startsWith('activity:') ? { rows: [], total: 0 } : { rows: [], comparableMonths: null }));
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'Logements : afficher le détail' }));
  await user.click(await screen.findByRole('radio', { name: /Bain nordique/ }));
  expect(screen.queryByRole('region', { name: 'Logements' })).not.toBeInTheDocument();
  release();
  expect(await screen.findByText('dont 41 h pendant des séjours, comptées dans les logements')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Logements' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Logements : afficher le détail' })).not.toBeInTheDocument();
});
