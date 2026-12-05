// specs/guest-app/guest-app-heating-control.md rules 3, 15 — the « Pièces » block: a pilotable room comes first as a tappable
// tile (label, temperature, setpoint, state chip); the others keep today's tile, and without a pilotable room nothing changes.
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { HOME } from './smartHomeFixtures';
import { heatedHome, heatingOf, homeRoutes } from './heatingFixtures';

describe('Domotique — heating tiles (rules 3, 15)', () => {
  it('a pilotable room is the first tile, enriched, with its setpoint and its state', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome() }));
    renderApp('/domotique');
    const tile = await screen.findByRole('button', { name: 'Chambre Marron : 18,4 degrés, Chauffe' });
    expect(within(tile).getByText('Chambre Marron')).toBeInTheDocument();
    expect(within(tile).getByText('18,4')).toBeInTheDocument();
    expect(within(tile).getByText('Consigne 20,0°')).toBeInTheDocument();
    expect(within(tile).getByText('Chauffe')).toBeInTheDocument();
    const tiles = [...document.querySelectorAll('.sh-rooms > *')].map((el) => el.querySelector('.n').textContent);
    expect(tiles).toEqual(['Chambre Marron', 'Séjour', 'Mezzanine']);
    expect(screen.getByText('Séjour').closest('button')).toBeNull();
  });

  it('frost reads « Consigne hors gel » and the other states keep their own word', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome(heatingOf({ on: false, state: 'frost', stateLabel: 'Hors gel' })) }));
    renderApp('/domotique');
    const tile = await screen.findByRole('button', { name: /Chambre Marron/ });
    expect(within(tile).getByText('Consigne hors gel')).toBeInTheDocument();
    expect(within(tile).getByText('Hors gel')).toBeInTheDocument();
  });

  it('tapping the tile opens the room page', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome() }));
    renderApp('/domotique');
    fireEvent.click(await screen.findByRole('button', { name: /Chambre Marron/ }));
    expect(await screen.findByRole('switch', { name: 'Chauffage' })).toBeInTheDocument();
  });

  it('rule 3 — without a pilotable room the page is today’s: no heating word, no button tile', async () => {
    stubApi(homeRoutes({ 'GET /home': { ...HOME, blocks: HOME.blocks.map((b) => (b.kind === 'rooms' ? { ...b, items: b.items.map((r) => ({ ...r, heating: null })) } : b)) } }));
    renderApp('/domotique');
    expect(await screen.findByText('Séjour')).toBeInTheDocument();
    expect(screen.queryByText(/Consigne/)).toBeNull();
    expect(screen.queryByText(/Chauffe/)).toBeNull();
    expect(document.querySelectorAll('.sh-rooms button')).toHaveLength(0);
  });
});
