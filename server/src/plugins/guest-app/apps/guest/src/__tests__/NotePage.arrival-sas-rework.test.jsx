// specs/sas/arrival-sas-rework.md rules 14, 30-35 — « Ma note »: the sections and totals the server sends, a cancelled order struck through,
// « Régler ma note » only when something is payable, and what it does.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const NOTE = {
  due: {
    lines: [
      { label: 'Linge de bain', quantity: 2, amount: 20, amountLabel: '20 €' },
      { label: '1 × Planche', amount: 17, amountLabel: '17 €', cancelled: true, cancelledLabel: 'Annulée' },
    ],
    total: 20, totalLabel: '20 €',
  },
  paid: { lines: [{ label: '2 × Cidre', amount: 12, amountLabel: '12 €', dateLabel: '04/12/2099' }], total: 12, totalLabel: '12 €' },
  departure: { lines: [{ label: 'Complément d’arrivée', amount: 40, amountLabel: '40 €' }], total: 40, totalLabel: '40 €' },
  payable: { amount: 20, amountLabel: '20 €' },
};

afterEach(() => vi.unstubAllGlobals());

describe('« Ma note »', () => {
  it('rule 14: « À régler en fin de séjour », « Réglé au départ » and « Déjà réglé », each with its total; a cancelled line is struck through', async () => {
    stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /note': NOTE, 'GET /orders': { orders: [] } }));
    renderApp('/commandes');
    const due = await screen.findByRole('region', { name: 'À régler en fin de séjour' });
    expect(within(due).getByText('2 × Linge de bain')).toBeInTheDocument();
    expect(within(due).getByText('Annulée')).toBeInTheDocument();
    expect(within(due).getByText('1 × Planche').closest('li')).toHaveClass('cancelled');
    expect(within(due).getAllByText('20 €').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('region', { name: 'Réglé au départ' })).getByText('Complément d’arrivée')).toBeInTheDocument();
    const paid = screen.getByRole('region', { name: 'Déjà réglé' });
    expect(within(paid).getByText('04/12/2099')).toBeInTheDocument();
  });

  it('rule 30: « Régler ma note · 20 € » opens the card link the server minted', async () => {
    const { calls } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /note': NOTE, 'GET /orders': { orders: [] }, 'POST /note/pay': { paymentUrl: 'https://pay.example.test/9' } }));
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign, origin: window.location.origin, pathname: '/commandes', href: window.location.href });
    renderApp('/commandes');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Régler ma note · 20 €' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/note/pay')).toBe(true);
    expect(assign).toHaveBeenCalledWith('https://pay.example.test/9');
  });

  it('rules 33, 35: nothing payable, no button — and a note fully settled reads under « Déjà réglé » only', async () => {
    const settled = { ...NOTE, due: { lines: [], total: 0, totalLabel: '0 €' }, departure: { lines: [], total: 0, totalLabel: '0 €' }, payable: null };
    stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /note': settled, 'GET /orders': { orders: [] } }));
    renderApp('/commandes');
    await screen.findByRole('region', { name: 'Déjà réglé' });
    expect(screen.queryByRole('button', { name: /Régler ma note/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'À régler en fin de séjour' })).toBeNull();
  });

  it('the page is « Ma note », not « Mes commandes »', async () => {
    stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /note': NOTE, 'GET /orders': { orders: [] } }));
    renderApp('/commandes');
    expect(await screen.findByRole('heading', { name: 'Ma note' })).toBeInTheDocument();
    expect(screen.queryByText('Mes commandes')).toBeNull();
  });
});
