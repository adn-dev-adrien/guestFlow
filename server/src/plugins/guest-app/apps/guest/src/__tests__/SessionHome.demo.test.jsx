// specs/guest-app/guest-app-demo-mode.md rules 29-31 — the home of a demo « Mon bain »: the gate tile opens the in-app keypad sheet (never a window), « Prolonger » ends on the confirmation
// that says nothing was ordered or paid, and the simulated orders carry the « Démo » chip.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { BATH_LODGING, CARD, demoBathMe } from './demoBathFixtures';

const routes = (over = {}) => baseRoutes({
  'GET /me': demoBathMe(), 'GET /lodging': BATH_LODGING, 'GET /me/session': CARD, ...over,
});

const ORDER = {
  id: 1,
  demo: true,
  status: 'confirmed',
  statusLabel: 'À régler sur place',
  lines: [{ label: 'Prolonger d’une heure', totalLabel: '45 €' }],
  total: 45,
  totalLabel: '45 €',
  promise: null,
  createdAt: '2099-07-07T15:00:00Z',
};

describe('SessionHome of a demo (rule 31)', () => {
  it('the gate tile opens the fictitious keypad sheet, never the gate app', async () => {
    stubApi(routes());
    const opened = [];
    window.open = (...args) => { opened.push(args); return null; };
    renderApp('/');
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: /Portail/ })).find((b) => b.classList.contains('tile')));
    expect(await screen.findByText('Ici, le voyageur ouvre le portail.')).toBeInTheDocument();
    expect(screen.getByLabelText('Code du clavier')).toHaveTextContent('1234');
    expect(screen.getByText('Démo : aucun portail n’est ouvert.')).toBeInTheDocument();
    expect(opened).toEqual([]);
  });

  it('the tile is usable, not « Accès en préparation »', async () => {
    stubApi(routes());
    renderApp('/');
    const tile = (await screen.findAllByRole('button', { name: /Portail/ })).find((b) => b.classList.contains('tile'));
    expect(tile).not.toBeDisabled();
    expect(screen.queryByText('Accès en préparation')).toBeNull();
  });

  it('a real gate state keeps its own behaviour: « en préparation » is not a button', async () => {
    stubApi(routes({ 'GET /me': demoBathMe({ tiles: [{ key: 'gate', label: 'Portail', order: 0, state: 'preparing' }] }) }));
    renderApp('/');
    expect((await screen.findAllByText('Accès en préparation')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Portail$/ })).toBeNull();
  });
});

describe('« Prolonger » and the orders of a demo (rules 29, 30)', () => {
  it('an extension ends on the confirmation, with the line saying nothing was ordered or paid, and « Démo » on the order', async () => {
    let extended = false;
    const { calls } = stubApi(routes({
      'GET /me/session': () => (extended ? { ...CARD, timeLabel: '15 h–18 h' } : CARD),
      'POST /session/extend/quote': { lines: [], total: 45, totalLabel: '45 €', endTime: '18:00' },
      'GET /shop': { open: true, canPayCard: false, canPayNote: true, noteLabel: 'Régler sur place', categories: [] },
      'POST /session/extend': () => { extended = true; return { orderId: 1, status: 'confirmed', demo: true }; },
      'GET /orders/1': ORDER,
    }));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Prolonger d’une heure/ }));
    const sheet = await screen.findByRole('dialog');
    await user.click(await within(sheet).findByRole('button', { name: /Régler sur place/ }));
    expect(await screen.findByText('Démo : rien n’a été commandé ni payé.')).toBeInTheDocument();
    const card = screen.getByRole('article');
    expect(within(card).getByText('Démo')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/session/extend')).toBe(true);
  });

  it('the orders of the session carry the « Démo » chip instead of the status', async () => {
    stubApi(routes({ 'GET /orders': { orders: [ORDER] } }));
    renderApp('/commandes');
    const card = await screen.findByRole('article');
    await waitFor(() => expect(within(card).getByText('Démo')).toBeInTheDocument());
    expect(within(card).queryByText('À régler sur place')).toBeNull();
  });
});
