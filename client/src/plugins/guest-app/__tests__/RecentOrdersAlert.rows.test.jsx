// specs/guest-app/guest-app.md rule 44bis — the home's « Commandes clients » card: one row per order, linked to the page the server wrote.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../guestAppApi', () => ({ __esModule: true, default: { getRecentOrders: vi.fn() } }));

import guestAppApi from '../guestAppApi';
import RecentOrdersAlert from '../RecentOrdersAlert';

const ATTENTION = { key: 'guest-orders-recent', severity: 'info', count: 2, title: 'Commandes clients', detail: 'Sur les dernières 24 h' };
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

const renderCard = () => render(<MemoryRouter><RecentOrdersAlert attention={ATTENTION} /></MemoryRouter>);

test('renders nothing when no order pushed in the last 24 hours', async () => {
  guestAppApi.getRecentOrders.mockResolvedValue({ alerts: [] });
  const { container } = renderCard();
  await vi.waitFor(() => expect(guestAppApi.getRecentOrders).toHaveBeenCalled());
  expect(container.firstChild).toBeNull();
});

test('draws one row per order: guest and lodging, its lines, its age, and links to the server\'s target', async () => {
  guestAppApi.getRecentOrders.mockResolvedValue({
    alerts: [
      { key: 'guest-order:5', to: '/reservations/12', clientName: 'Marie Le Goff', propertyName: 'La Granja', linesLabel: 'Ménage (sur la note)', createdAt: hoursAgo(2) },
      { key: 'guest-order:6', to: '/commandes-app?order=6', clientName: 'Paul', propertyName: 'Bain · 19:00–21:00', linesLabel: '2 × Cidre (à régler sur place)', createdAt: hoursAgo(1) },
    ],
  });
  renderCard();
  expect(await screen.findByText('Marie Le Goff · La Granja')).toBeInTheDocument();
  expect(screen.getByText('Ménage (sur la note)')).toBeInTheDocument();
  expect(screen.getByText('Commandée il y a 2 h')).toBeInTheDocument();
  const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
  expect(hrefs[0]).toMatch(/^\/reservations\/12/);
  expect(hrefs[1]).toMatch(/^\/commandes-app\?order=6/);
});
