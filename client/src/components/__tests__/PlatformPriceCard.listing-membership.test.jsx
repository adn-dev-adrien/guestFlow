// specs/platforms/grouped-listing-price-grid.md rule 11 — the « Prix plateformes » card of a member says where its prices go.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

import PlatformPriceCard from '../PlatformPriceCard';
import { pricingApi } from '../../services/pricingApi';
import { calendarApi } from '../../services/calendarApi';

vi.mock('../../services/pricingApi', () => ({ __esModule: true, pricingApi: { getPlatformPrices: vi.fn() } }));
vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPropertyIcalListings: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  pricingApi.getPlatformPrices.mockResolvedValue({ platforms: [], seasons: [] });
});

test('names each listing the property belongs to, linked to Plateformes', async () => {
  calendarApi.getPropertyIcalListings.mockResolvedValue([{ id: 7, name: 'La Granja XXL' }]);
  render(<MemoryRouter><PlatformPriceCard propertyId={1} /></MemoryRouter>);
  const line = await screen.findByTestId('price-listing-7');
  expect(line).toHaveTextContent('Ces prix entrent dans l\'annonce groupée « La Granja XXL ».');
  expect(screen.getByRole('link', { name: 'La Granja XXL' })).toHaveAttribute('href', '/settings/plateformes');
});

test('says nothing for a property that belongs to no listing', async () => {
  calendarApi.getPropertyIcalListings.mockResolvedValue([]);
  render(<MemoryRouter><PlatformPriceCard propertyId={1} /></MemoryRouter>);
  await screen.findByText(/Prix plateformes/);
  expect(screen.queryByText(/annonce groupée/)).not.toBeInTheDocument();
});
