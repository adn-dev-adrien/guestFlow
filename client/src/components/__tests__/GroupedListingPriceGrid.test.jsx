// GroupedListingPriceGrid — specs/platforms/grouped-listing-price-grid.md §6: the prices to type, the changed cell, the notice,
// the button and the refusal reason. Every value is the server's.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';

const toast = vi.hoisted(() => ({ showSuccess: vi.fn(), showError: vi.fn() }));
vi.mock('../DialogProvider', () => ({ __esModule: true, useToast: () => toast }));
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getListingPriceGrid: vi.fn(), markListingPricesReported: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import GroupedListingPriceGrid from '../GroupedListingPriceGrid';

const GRID = {
  computable: true,
  reason: null,
  guests: 15,
  cleaningTotal: 110,
  baseNights: 2,
  channels: [
    { id: 'direct', name: 'direct', commissionPercent: 5, isDirect: true, directVia: ['Lodgify'] },
    { id: 2, name: 'Airbnb', commissionPercent: 15.5, isDirect: false },
  ],
  seasons: [{ label: 'Très basse', minNights: 2, byChannel: { direct: 566, 2: 640 }, reportedByChannel: null }],
  discounts: [{ nights: 3, percent: 18, reportedPercent: null }, { nights: 4, percent: 27, reportedPercent: null }],
  reportedAt: null,
  changed: false,
  notice: null,
};
const CHANGED = {
  ...GRID,
  seasons: [{ ...GRID.seasons[0], byChannel: { direct: 580, 2: 640 }, reportedByChannel: { direct: 566 } }],
  discounts: [{ nights: 3, percent: 17, reportedPercent: 18 }, { nights: 4, percent: 27, reportedPercent: null }],
  reportedAt: '2026-12-20', // date-literal-ok: a payload value the component never compares with today
  changed: true,
  notice: 'Prix modifiés depuis le report du 20/12/2026 : à saisir sur les plateformes.',
};

beforeEach(() => { vi.clearAllMocks(); });

test('draws the prices by channel and season, the discount line and the capacity caption', async () => {
  calendarApi.getListingPriceGrid.mockResolvedValue(GRID);
  render(<GroupedListingPriceGrid listingId={7} />);
  expect(await screen.findByTestId('price-direct-Très basse')).toHaveTextContent('566 €');
  expect(screen.getByTestId('price-2-Très basse')).toHaveTextContent('640 €');
  expect(screen.getByText('Lodgify')).toBeInTheDocument();
  expect(screen.getByText('2 nuits min.')).toBeInTheDocument();
  expect(screen.getByTestId('price-grid-discounts')).toHaveTextContent('3 nuits −18 % · 4 nuits −27 %');
  expect(screen.getByText(/Pour 15 personnes, ménage compris/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('before any report the button is enabled and stores the grid', async () => {
  calendarApi.getListingPriceGrid.mockResolvedValue(GRID);
  calendarApi.markListingPricesReported.mockResolvedValue({ ...GRID, reportedAt: '2026-12-27' }); // date-literal-ok: payload value, never compared with today
  render(<GroupedListingPriceGrid listingId={7} />);
  const button = await screen.findByRole('button', { name: 'Marquer comme reporté' });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(calendarApi.markListingPricesReported).toHaveBeenCalledWith(7, undefined));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Marquer comme reporté' })).toBeDisabled());
  expect(toast.showSuccess).toHaveBeenCalled();
});

test('a save elsewhere in the app reloads the grid', async () => {
  calendarApi.getListingPriceGrid.mockResolvedValue(GRID);
  render(<GroupedListingPriceGrid listingId={7} />);
  await screen.findByRole('button', { name: 'Marquer comme reporté' });
  window.dispatchEvent(new CustomEvent('guestflow:data-changed'));
  await waitFor(() => expect(calendarApi.getListingPriceGrid).toHaveBeenCalledTimes(2));
});

test('a changed cell shows the reported value struck beside the new one, with the notice', async () => {
  calendarApi.getListingPriceGrid.mockResolvedValue(CHANGED);
  render(<GroupedListingPriceGrid listingId={7} />);
  const cell = await screen.findByTestId('price-direct-Très basse');
  expect(cell.querySelector('s')).toHaveTextContent('566 €');
  expect(cell).toHaveTextContent('580 €');
  expect(within(screen.getByTestId('price-2-Très basse')).queryByText('640 €', { selector: 's' })).toBeNull();
  expect(screen.getByTestId('price-grid-discounts').querySelector('s')).toHaveTextContent('−18 %');
  expect(screen.getByText(CHANGED.notice)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Marquer comme reporté' })).toBeEnabled();
});

test('a reported and unchanged grid disables the button', async () => {
  // date-literal-ok: payload value, never compared with today
  calendarApi.getListingPriceGrid.mockResolvedValue({ ...GRID, reportedAt: '2026-12-20' });
  render(<GroupedListingPriceGrid listingId={7} />);
  expect(await screen.findByRole('button', { name: 'Marquer comme reporté' })).toBeDisabled();
});

test('a grid that cannot be computed says why, without a table or a button', async () => {
  calendarApi.getListingPriceGrid.mockResolvedValue({ computable: false, reason: 'Grille non calculée : L’annexe a plusieurs saisons.' });
  render(<GroupedListingPriceGrid listingId={7} />);
  expect(await screen.findByText('Grille non calculée : L’annexe a plusieurs saisons.')).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Marquer comme reporté' })).not.toBeInTheDocument();
});
