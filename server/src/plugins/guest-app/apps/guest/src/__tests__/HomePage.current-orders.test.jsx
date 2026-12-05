// specs/guest-app/guest-app.md rule 38bis — « Commandes en cours » shows only an order the server says is in progress:
// a booked bath (its card is already on the home) or a delivered order no longer brings the row.
import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

const order = (over) => ({ id: 12, status: 'paid', statusLabel: 'Payée', lines: [], ...over });

it('rule 38bis: no row when no order is in progress', async () => {
  const { calls } = stubApi(baseRoutes({ 'GET /orders': { orders: [order({ inProgress: false })] } }));
  renderApp('/');
  await screen.findByRole('heading', { name: 'Bonjour Marie' });
  await waitFor(() => expect(calls.some((c) => c.path === '/orders')).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole('heading', { name: 'Commandes en cours' })).toBeNull();
});

it('rule 38bis: the row shows the order in progress', async () => {
  stubApi(baseRoutes({ 'GET /orders': { orders: [order({ id: 7, inProgress: false }), order({ id: 9, inProgress: true, promise: 'Livrée ce soir vers 18 h' })] } }));
  renderApp('/');
  expect(await screen.findByRole('heading', { name: 'Commandes en cours' })).toBeTruthy();
  expect(screen.getByText('Commande n° 9')).toBeTruthy();
  expect(screen.getByText('Livrée ce soir vers 18 h')).toBeTruthy();
});
