import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

import PlatformPriceCard from '../PlatformPriceCard';
import { pricingApi } from '../../services/pricingApi';

// specs/platforms/platform-price-from-commission.md + specs/pricing/tariff-recipes.md §3.6 items 31-34 —
// the « Prix plateformes » grid: one row per channel (Direct first), whole-euro prices per season,
// extra-guest column. The commission % is read-only here: it is edited on Paramètres → Plateformes
// (specs/settings/settings-rationalization.md rule 19).

vi.mock('../../services/pricingApi', () => ({ __esModule: true, pricingApi: { getPlatformPrices: vi.fn() } }));

const GRID = {
  platforms: [
    { id: 1, name: 'Direct', commissionPercent: 5, isDirect: true, directVia: ['Lodgify'] },
    { id: 2, name: 'Airbnb', commissionPercent: 15.5, isDirect: false },
    { id: 3, name: 'Booking', commissionPercent: 15, isDirect: false },
  ],
  seasons: [
    {
      ruleId: 1, label: 'Basse', netPerNight: 160, extraGuestNet: 25, extraGuestPriceUnit: 'per_night',
      byPlatform: { 1: 179, 2: 190, 3: 189 },
      extraGuestByPlatform: { 1: 27, 2: 30, 3: 30 },
    },
    {
      ruleId: 2, label: 'Haute', netPerNight: 225, extraGuestNet: 25, extraGuestPriceUnit: 'per_night',
      byPlatform: { 1: 247, 2: 267, 3: 265 },
      extraGuestByPlatform: { 1: 27, 2: 30, 3: 30 },
    },
  ],
};

const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => { vi.clearAllMocks(); });

test('renders one row per channel, Direct first with its caption, whole-euro prices', async () => {
  pricingApi.getPlatformPrices.mockResolvedValue(GRID);
  render(<PlatformPriceCard propertyId={1} />);
  // Await the RENDERED grid, not merely the fetch call: the state update lands a tick later and
  // asserting on the call alone makes the test flaky under a loaded full-suite run.
  await screen.findByText('Lodgify');
  expect(pricingApi.getPlatformPrices).toHaveBeenCalledWith(1);
  const rows = screen.getAllByRole('row');
  // header + 3 channel rows; Direct is the first body row
  expect(rows[1]).toHaveTextContent('Direct');
  // specs/plugins/plugins-phase-p-productisation.md rule 19 — the caption names the platforms counted as direct.
  expect(rows[1]).toHaveTextContent('Lodgify');
  expect(rows[1]).toHaveTextContent('179 €');
  expect(rows[1]).toHaveTextContent('247 €');
  expect(rows[1]).toHaveTextContent('27 €');
  const airbnbRow = rows.find((r) => r.textContent.includes('Airbnb'));
  expect(airbnbRow).toHaveTextContent('190 €');
  expect(airbnbRow).toHaveTextContent('267 €');
  expect(airbnbRow).toHaveTextContent('30 €');
});

test('header shows the seasons with their net target and the per-night extra column label', async () => {
  pricingApi.getPlatformPrices.mockResolvedValue(GRID);
  render(<PlatformPriceCard propertyId={1} />);
  await screen.findByText('Basse');
  expect(screen.getByText(/net 160,00 €/)).toBeInTheDocument();
  expect(screen.getByText('Personne supp. / nuit')).toBeInTheDocument();
});

test('only the Direct row present → still the platforms empty-state hint', async () => {
  pricingApi.getPlatformPrices.mockResolvedValue({ platforms: [GRID.platforms[0]], seasons: GRID.seasons });
  render(<PlatformPriceCard propertyId={1} />);
  expect(await screen.findByText(/Aucune plateforme/i)).toBeInTheDocument();
});

test('platforms but no seasons → seasons hint', async () => {
  pricingApi.getPlatformPrices.mockResolvedValue({ platforms: GRID.platforms, seasons: [] });
  render(<PlatformPriceCard propertyId={1} />);
  expect(await screen.findByText(/Aucune saison tarifaire/i)).toBeInTheDocument();
});

test('the commission is shown read-only, with a link to the Plateformes page', async () => {
  pricingApi.getPlatformPrices.mockResolvedValue(GRID);
  render(<PlatformPriceCard propertyId={1} />);
  expect(await screen.findByLabelText('Commission Airbnb')).toHaveTextContent('15,5 %');
  expect(screen.getByLabelText('Commission Direct')).toHaveTextContent('5 %');
  expect(screen.queryByRole('spinbutton')).toBeNull();
  expect(screen.getByRole('link', { name: 'Plateformes' })).toHaveAttribute('href', '/settings/plateformes');
});
