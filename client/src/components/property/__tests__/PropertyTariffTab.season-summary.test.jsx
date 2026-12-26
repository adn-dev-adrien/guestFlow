// specs/settings/settings-fewer-fields.md rule 27 (settings-10) — the « Tarifs » tab shows one summary line per season, only
// the next range, never the past ones; the full table lives on « Gestion tarifaire ».
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../hooks/useVatRegime', () => ({ __esModule: true, default: () => ({ state: null }) }));

import PropertyTariffTab from '../PropertyTariffTab';

const sorted = (r) => [...(r.dateRanges || [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
const property = {
  tariffRecipeId: null,
  pricingRules: [
    { id: 1, label: 'Basse saison', pricePerNight: 179, minNights: 2, color: '#4caf50', dateRanges: [
      { startDate: '2020-01-01', endDate: '2020-04-03' }, { startDate: '2999-02-01', endDate: '2999-03-01' }, { startDate: '2999-11-01', endDate: '2999-12-01' }] },
    { id: 2, label: 'Été fini', pricePerNight: 250, minNights: 1, pricingMode: 'progressive', dateRanges: [{ startDate: '2020-07-01', endDate: '2020-08-01' }] },
  ],
};

test('one line per season: name, price, minimum nights and the next range only', () => {
  render(<ThemeProvider theme={theme}><MemoryRouter>
    <PropertyTariffTab property={property} form={{}} updateField={() => {}} onZeroFocus={() => {}} canManage onOpenTariffs={() => {}} getSortedSeasonRanges={sorted} />
  </MemoryRouter></ThemeProvider>);
  const lines = within(screen.getByRole('list', { name: 'Saisons' })).getAllByRole('listitem');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toHaveTextContent('Basse saison');
  expect(lines[0]).toHaveTextContent('2 nuits min.');
  expect(lines[0]).toHaveTextContent('01/02/2999 → 01/03/2999');
  expect(lines[0]).not.toHaveTextContent('01/01/2020');
  expect(lines[0]).not.toHaveTextContent('01/11/2999');
  expect(lines[1]).toHaveTextContent('aucune période à venir');
  expect(lines[1]).toHaveTextContent('(dégressif)');
  expect(screen.queryByRole('table')).toBeNull();
});
