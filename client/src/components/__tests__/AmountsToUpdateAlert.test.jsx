// specs/platforms/ical-date-change-auto-approval.md rule 11 — « Montants à mettre à jour »: one row per stay, « Ouvrir sur <plateforme> »
// only when the server knows the platform link, « Montants à jour » posts and removes the row.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getAmountsToUpdate: vi.fn(), markAmountsToUpdateDone: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import AmountsToUpdateAlert from '../AmountsToUpdateAlert';

const ATTENTION = { key: 'amounts-to-update', severity: 'todo', count: 2, title: 'Montants à mettre à jour', detail: '2 séjours aux dates modifiées' };
const ITEM = {
  reservationId: 90, clientName: 'Camille Sierra', propertyName: 'La Granja', platform: 'Booking', platformLabel: 'Booking', auto: true,
  previousStartDate: '2099-06-11', previousEndDate: '2099-06-12', startDate: '2099-06-11', endDate: '2099-06-13',
  changedAt: '2099-01-01 10:00:00', platformUrl: 'https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?hotel_id=1&res_id=2',
};
const OTHER = { ...ITEM, reservationId: 91, clientName: 'Ana Test', platform: 'GitesDeFrance', platformLabel: 'Gîtes de France', platformUrl: null };

const renderCard = () => render(<MemoryRouter><AmountsToUpdateAlert attention={ATTENTION} /></MemoryRouter>);

beforeEach(() => {
  dashboardApi.getAmountsToUpdate.mockReset().mockResolvedValue({ items: [ITEM, OTHER] });
  dashboardApi.markAmountsToUpdateDone.mockReset().mockResolvedValue({ ok: true });
});

test('one row per stay: client · logement, and the platform button only where a link exists', async () => {
  renderCard();
  expect(await screen.findByText('Camille Sierra · La Granja')).toBeInTheDocument();
  expect(screen.getByText('Ana Test · La Granja')).toBeInTheDocument();
  const open = screen.getAllByRole('link', { name: /Ouvrir sur/ });
  expect(open).toHaveLength(1);
  expect(open[0]).toHaveAttribute('href', ITEM.platformUrl);
  expect(open[0]).toHaveAttribute('target', '_blank');
  expect(screen.getAllByRole('link', { name: 'Voir la fiche' })).toHaveLength(2);
});

test('« Montants à jour » posts for that stay and removes its row at once', async () => {
  renderCard();
  await screen.findByText('Camille Sierra · La Granja');
  await userEvent.click(screen.getAllByRole('button', { name: 'Montants à jour' })[0]);
  expect(screen.queryByText('Camille Sierra · La Granja')).toBeNull();
  await waitFor(() => expect(dashboardApi.markAmountsToUpdateDone).toHaveBeenCalledWith(90));
  expect(screen.getByText('Ana Test · La Granja')).toBeInTheDocument();
});

test('a refusal puts the row back', async () => {
  dashboardApi.markAmountsToUpdateDone.mockRejectedValueOnce(new Error('nope'));
  renderCard();
  await screen.findByText('Camille Sierra · La Granja');
  await userEvent.click(screen.getAllByRole('button', { name: 'Montants à jour' })[0]);
  await waitFor(() => expect(screen.getByText('Camille Sierra · La Granja')).toBeInTheDocument());
});

test('nothing to update draws nothing', async () => {
  dashboardApi.getAmountsToUpdate.mockResolvedValue({ items: [] });
  const { container } = renderCard();
  await waitFor(() => expect(dashboardApi.getAmountsToUpdate).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
