// specs/sas/arrival-sas-rework.md rule 14 (amended 2026-12-04) — « Ma note » lists what the guest ordered: an offered order (the bath the stay
// includes, `payment: 'none'`) is never listed under « Commandes »; a priced order still is.
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const EMPTY = { lines: [], total: 0, totalLabel: '0 €' };
const NOTE = { due: EMPTY, paid: EMPTY, departure: EMPTY, payable: null };
const order = (id, payment, label, totalLabel) => ({
  id, status: 'confirmed', statusLabel: 'Confirmée', payment, fulfilment: 'delivery', createdAt: '2099-07-04T10:00:00.000Z',
  lines: [{ kind: payment === 'none' ? 'resource' : 'option', label, totalLabel }], totalLabel,
});

describe('« Ma note » — offered orders', () => {
  it('rule 14: the offered bath is not listed under « Commandes », a priced order is', async () => {
    stubApi(baseRoutes({
      'GET /me': ME_STAY,
      'GET /note': NOTE,
      'GET /orders': { orders: [order(1, 'none', 'Bain nordique · offert', '0 €'), order(2, 'note', '2 × Cidre', '12 €')] },
    }));
    renderApp('/commandes');
    const list = await screen.findByRole('region', { name: 'Commandes' });
    expect(within(list).getByText('2 × Cidre')).toBeInTheDocument();
    expect(within(list).queryByText(/Bain nordique/)).toBeNull();
  });

  it('rule 14: an offered bath alone leaves « Ma note » empty', async () => {
    stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /note': NOTE, 'GET /orders': { orders: [order(1, 'none', 'Bain nordique · offert', '0 €')] } }));
    renderApp('/commandes');
    expect(await screen.findByText('Rien à régler pour le moment.')).toBeInTheDocument();
    expect(screen.queryByText(/Bain nordique/)).toBeNull();
  });
});
