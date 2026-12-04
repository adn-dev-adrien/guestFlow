// specs/guest-app/guest-app-feedback-4-14.md rules 6-8 — a tile that opens later is drawn locked in its place (dimmed icon, a padlock), a tap shows the
// server's words in the toast and nothing opens, and the arrival-day sentence is gone from the stay card.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const WHEN = 'Encore un peu de patience : disponible aujourd\'hui dès 16 h.';
const PRE = {
  ...ME_STAY,
  mode: 'preArrival',
  stay: { ...ME_STAY.stay, statusLine: 'Arrivée aujourd’hui à partir de 16 h' },
  tiles: [
    { key: 'gate', label: 'Portail', order: 0, locked: true, opensAt: '2099-07-06T14:00:00.000Z', lockedMessage: WHEN },
    { key: 'wifi', label: 'Wifi', order: 1 },
    { key: 'home', label: 'Domotique', order: 2, locked: true, opensAt: '2099-07-06T10:00:00.000Z', lockedMessage: 'Encore un peu de patience : disponible aujourd\'hui dès 12 h.' },
  ],
};

// The server's `/lodging` does not list a locked module (no route, no tab).
const OPEN_MODULES = LODGING.modules.filter((m) => m.key !== 'gate');
const routes = (over = {}) => baseRoutes({ 'GET /me': PRE, 'GET /lodging': { ...LODGING, modules: OPEN_MODULES }, ...over });

afterEach(() => vi.unstubAllGlobals());

describe('the home — locked tiles', () => {
  it('rule 6: a locked tile is drawn where it will be, with a padlock, announced as not available yet', async () => {
    stubApi(routes());
    renderApp('/');
    const gate = await screen.findByRole('button', { name: 'Portail · Pas encore disponible' });
    expect(gate).toHaveClass('locked');
    expect(gate).toHaveAttribute('aria-disabled', 'true');
    expect(gate.querySelector('svg.lk')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Domotique · Pas encore disponible' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Wifi' })).not.toHaveClass('locked');
  });

  it('rule 7: tapping a locked tile shows the server\'s words in the toast and opens nothing', async () => {
    const { calls } = stubApi(routes());
    const opened = [];
    window.open = (...args) => { opened.push(args); return null; };
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Portail · Pas encore disponible' }));
    expect((await screen.findAllByText(WHEN)).length).toBeGreaterThan(0);
    expect(opened).toEqual([]);
    expect(calls.some((c) => c.path === '/gate')).toBe(false);
  });

  it('rule 6: a locked tile has no tab and no route', async () => {
    stubApi(routes());
    renderApp('/domotique');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Domotique$/ })).toBeNull();
    expect(document.querySelector('.tabbar').textContent).not.toMatch(/Domotique|Portail/);
  });

  it('rule 8: the stay card keeps its ordinary status line, no arrival-day sentence', async () => {
    stubApi(routes({ 'GET /me': { ...PRE, openingLine: 'Votre séjour commence aujourd’hui à 16 h — le portail et la boutique s’ouvriront à 13 h.' } }));
    renderApp('/');
    expect(await screen.findByText('Arrivée aujourd’hui à partir de 16 h')).toBeInTheDocument();
    expect(screen.queryByText(/s’ouvriront/)).toBeNull();
  });
});
