// specs/guest-app/guest-app-feedback-4-14.md rule 9 — a tile that opened today carries « Nouveau » and an ocre border until the guest taps it once or the day the server
// named (`newUntil`) ends; the device remembers only which tiles were tapped.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { tappedTiles } from '../services/device';

const HOUR = 60 * 60 * 1000;
const meWith = (newUntil) => ({ ...ME_STAY, tiles: ME_STAY.tiles.map((t) => (t.key === 'wifi' ? { ...t, opensAt: new Date(Date.now() - HOUR).toISOString(), ...(newUntil ? { newUntil } : {}) } : t)) });
const later = () => new Date(Date.now() + 5 * HOUR).toISOString();

afterEach(() => vi.unstubAllGlobals());

describe('the home — new tiles', () => {
  it('a tile with a `newUntil` still to come is marked, with the ocre border', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith(later()) }));
    renderApp('/');
    const tile = await screen.findByRole('button', { name: /Wifi/ });
    expect(tile).toHaveClass('new');
    expect(tile).toHaveTextContent('Nouveau');
    expect(screen.getAllByText('Nouveau')).toHaveLength(1);
  });

  it('the first tap removes the mark, and the device remembers it for that day', async () => {
    const until = later();
    stubApi(baseRoutes({ 'GET /me': meWith(until) }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: /Wifi/ }));
    expect(screen.queryByText('Nouveau')).toBeNull();
    expect(tappedTiles.has('wifi', until)).toBe(true);
    expect(tappedTiles.has('wifi', later() + 'x')).toBe(false);
  });

  it('a tile already tapped on this device is not marked again after a reload', async () => {
    const until = later();
    tappedTiles.add('wifi', until);
    stubApi(baseRoutes({ 'GET /me': meWith(until) }));
    renderApp('/');
    expect(await screen.findByRole('button', { name: /Wifi/ })).not.toHaveClass('new');
  });

  it('a `newUntil` already past, or none, draws an ordinary tile', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith(new Date(Date.now() - 60 * 1000).toISOString()) }));
    renderApp('/');
    expect(await screen.findByRole('button', { name: /Wifi/ })).not.toHaveClass('new');
    expect(screen.queryByText('Nouveau')).toBeNull();
  });

  it('an entry whose day is over is dropped the next time one is written', () => {
    const past = new Date(Date.now() - HOUR).toISOString();
    tappedTiles.add('gate', past);
    tappedTiles.add('home', later());
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).tappedTiles).toHaveLength(1);
  });
});
