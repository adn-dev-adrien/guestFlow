// specs/pricing/pricing-min-nights-per-range.md §6 rule 11 (settings-11) — the pricing calendar opens on the 12 coming months.

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

const routerState = vi.hoisted(() => ({ id: '2', navigate: () => {} }));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useParams: () => ({ id: routerState.id }),
    useNavigate: () => routerState.navigate,
    useLocation: () => ({ search: '' }),
  };
});
vi.mock('../../components/property/TariffRecipeCard', () => ({ default: () => null }));
vi.mock('../../components/PlatformPriceCard', () => ({ default: () => null }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getPublicHolidays: vi.fn() } }));
vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getProperty: vi.fn(), getProperties: vi.fn() } }));
vi.mock('../../services/pluginsApi', () => ({ pluginsApi: { getSchoolHolidays: vi.fn() } }));
vi.mock('../../services/pricingApi', () => ({
  pricingApi: {
    addPricingRule: vi.fn(),
    updatePricingRule: vi.fn(),
    deletePricingRule: vi.fn(),
    applyPricingRulesToProperty: vi.fn(),
    assignPricingDateRange: vi.fn(),
    previewProgressivePricing: vi.fn(),
  },
}));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { pluginsApi } from '../../services/pluginsApi';
import DialogProvider from '../../components/DialogProvider';
import PropertyPricingSeasonsPage from '../PropertyPricingSeasonsPage';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const TODAY = new Date('2026-12-26T10:00:00Z');

const SEASONS = [{
  id: 1, label: 'Basse saison', color: '#4caf50', pricePerNight: 179, pricingMode: 'fixed',
  minNights: 1, maxNights: 7, seasonKey: 'low', progressiveTiers: [],
  dateRanges: [{ startDate: '2026-01-01', endDate: '2026-04-03' }, { startDate: '2027-02-01', endDate: '2027-03-01' }],
}];

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(TODAY);
  catalogueApi.getProperty.mockResolvedValue({
    id: 2, name: 'Aventura Lodge', pricingRules: SEASONS.map((s) => ({ ...s, dateRangesVisible: s.dateRanges })),
    closureRanges: [], tariffRecipeId: null, tariffRecipeVersion: null, rateInclusions: [],
  });
  catalogueApi.getProperties.mockResolvedValue([{ id: 2, name: 'Aventura Lodge' }]);
  calendarApi.getPublicHolidays.mockResolvedValue([]);
  pluginsApi.getSchoolHolidays.mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); });

test('on 26 December the calendar opens on the 12 coming months, not on a year that is over', async () => {
  render(<DialogProvider><PropertyPricingSeasonsPage /></DialogProvider>);
  await screen.findByText('Basse saison');
  expect(screen.getByText(/^déc\. 2026$/)).toBeInTheDocument();
  expect(screen.getByText('déc. 2026 – nov. 2027')).toBeInTheDocument();
  expect(screen.getByText(/^févr\. 2027$/)).toBeInTheDocument();
  expect(screen.queryByText(/^janv\. 2026$/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '12 mois suivants' }));
  expect(screen.getByText('déc. 2027 – nov. 2028')).toBeInTheDocument();
});
