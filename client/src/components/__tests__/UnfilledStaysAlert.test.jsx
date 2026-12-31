// specs/platforms/mail-intake-on-ical-arrival.md rules 9-10 — one line per unfilled iCal stay, opening its fiche; « Vu » after 24 hours.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getUnfilledStays: vi.fn(), acknowledgeUnfilledStay: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import UnfilledStaysAlert from '../UnfilledStaysAlert';

const ATTENTION = { key: 'unfilled-stays', severity: 'todo', count: 1, title: 'Réservations à compléter', detail: '1 fiche à compléter' };
const renderCard = () => render(<MemoryRouter><UnfilledStaysAlert attention={ATTENTION} /></MemoryRouter>);

test('a line names the platform, the logement and the dates, and opens the fiche', async () => {
  dashboardApi.getUnfilledStays.mockResolvedValue({ items: [{ reservationId: 7, platform: 'GreenGo', propertyName: 'La Granja', startDate: '2099-06-11', endDate: '2099-06-13' }] });
  renderCard();
  const link = await screen.findByRole('link', { name: /Ouvrir la fiche : GreenGo · La Granja/ });
  expect(link).toHaveTextContent(/GreenGo · La Granja · 11 juin 2099 → 13 juin 2099 — aucun mail trouvé/);
  expect(link.getAttribute('href')).toMatch(/^\/reservations\/7/);
});

test('« Vu » only when the server allows it; it posts and removes the line', async () => {
  const item = { platform: 'GreenGo', propertyName: 'La Granja', startDate: '2099-06-11', endDate: '2099-06-13' };
  dashboardApi.getUnfilledStays.mockResolvedValue({ items: [{ ...item, reservationId: 7, canAcknowledge: true }, { ...item, reservationId: 8, canAcknowledge: false }] });
  dashboardApi.acknowledgeUnfilledStay.mockResolvedValue({ ok: true });
  renderCard();
  const seen = await screen.findByRole('button', { name: /^Vu/ });
  expect(screen.getByText(/aucun mail reçu en 24 h/)).toBeInTheDocument();
  expect(screen.getByText(/aucun mail trouvé/)).toBeInTheDocument();
  await userEvent.click(seen);
  expect(dashboardApi.acknowledgeUnfilledStay).toHaveBeenCalledWith(7);
  await waitFor(() => expect(screen.queryByText(/aucun mail reçu en 24 h/)).toBeNull());
});

test('nothing is drawn when the list is empty', async () => {
  dashboardApi.getUnfilledStays.mockResolvedValue({ items: [] });
  const { container } = renderCard();
  await waitFor(() => expect(dashboardApi.getUnfilledStays).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
