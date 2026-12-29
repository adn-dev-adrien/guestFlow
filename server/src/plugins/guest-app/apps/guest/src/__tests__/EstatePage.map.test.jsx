// specs/guest-app/guest-app-estate-map.md rules 4-12c — the map's page: points, the sheet and its two heights, next / previous, locked
// cards, the first descent, Escape and the return of the focus. MapLibre is a stand-in.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { device } from '../services/device';
import { renderApp, stubApi } from './guestFixtures';
import { ESTATE, estateRoutes, GOATS } from './estateFixtures';
import { state } from './fakeMaplibre';

vi.mock('maplibre-gl', () => import('./fakeMaplibre'));

const map = () => state.maps.at(-1);
const pin = (name) => screen.findByRole('button', { name });
const card = () => screen.queryByRole('dialog', { name: /Les / });

beforeEach(() => {
  state.maps = [];
  state.markers = [];
  device.set('estateSeen', true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({}));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Le domaine — the map and the sheet', () => {
  it('one button per card, the locked one named as such', async () => {
    stubApi(estateRoutes());
    renderApp('/domaine');
    expect(await pin('Les brebis')).toBeInTheDocument();
    expect(await pin('Les chèvres, pas encore accessible')).toHaveClass('locked');
    expect(screen.getByText('© IGN')).toBeInTheDocument();
    expect(card()).toBeNull();
  });

  it('rules 7, 8: a touch flies to the card, raises the sheet, next skips the locked card, Escape closes and gives the focus back', async () => {
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    await user.click(await pin('Les brebis'));
    expect(map().flyTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [4.63, 45.16], zoom: 18.1, bearing: 15, pitch: 55 }));
    const sheet = await screen.findByRole('dialog', { name: 'Les brebis' });
    expect(sheet).toHaveFocus();
    const grab = screen.getByRole('button', { name: 'Agrandir la fiche' });
    await user.click(grab);
    expect(sheet).toHaveClass('full');
    await user.click(screen.getByRole('button', { name: 'Réduire la fiche' }));
    expect(sheet).not.toHaveClass('full');
    await user.click(screen.getByRole('button', { name: 'Les abeilles ›' }));
    expect(screen.getByRole('dialog', { name: 'Les abeilles' })).toBeInTheDocument();
    expect(screen.getByText('La ruche.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(card()).toBeNull();
    expect(screen.getByRole('button', { name: 'Les abeilles' })).toHaveFocus();
  });

  it('rule 12b: a locked card moves nothing and only says to wait', async () => {
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    await user.click(await pin('Les chèvres, pas encore accessible'));
    expect(screen.getByRole('status')).toHaveTextContent('Les chèvresUn peu de patience, on en garde pour le jour de l\'arrivée au domaine.');
    expect(map().flyTo).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('closed before the sheet rose: it never rises', async () => {
    stubApi(estateRoutes());
    renderApp('/domaine');
    const sheep = await pin('Les brebis');
    vi.useFakeTimers();
    fireEvent.click(sheep);
    fireEvent.click(screen.getByRole('button', { name: 'Voir tout le domaine' }));
    act(() => { vi.advanceTimersByTime(2000); });
    expect(card()).toBeNull();
  });

  it('reads the cards again when the app comes back to the front', async () => {
    const { calls } = stubApi(estateRoutes({ 'GET /estate': () => (calls.filter((c) => c.path === '/estate').length > 1 ? { ...ESTATE, cards: [{ ...GOATS, locked: false, blocks: [], view: {} }] } : ESTATE) }));
    renderApp('/domaine');
    await pin('Les brebis');
    fireEvent(document, new Event('visibilitychange'));
    expect(await pin('Les chèvres')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Les brebis' })).toBeNull());
  });

  it('first opening: descends from the globe, « Passer » jumps to the estate, and it is remembered', async () => {
    device.set('estateSeen', null);
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    await pin('Les brebis');
    expect(map().options.zoom).toBe(1.1);
    act(() => map().fire('load'));
    expect(map().easeTo).toHaveBeenCalled();
    expect(device.get('estateSeen')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Passer' }));
    expect(map().stop).toHaveBeenCalled();
    expect(map().jumpTo).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 42 }));
    expect(screen.queryByRole('button', { name: 'Passer' })).toBeNull();
    act(() => map().fire('moveend'));
    expect(map().flyTo).not.toHaveBeenCalled();
  });

  it('rule 11: reduced motion: no descent, no flight', async () => {
    device.set('estateSeen', null);
    vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduced-motion'), addEventListener: () => {}, removeEventListener: () => {} }));
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    await user.click(await pin('Les brebis'));
    expect(map().options.zoom).toBe(16);
    expect(map().flyTo).not.toHaveBeenCalled();
    expect(map().jumpTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [4.63, 45.16] }));
    expect(await screen.findByRole('dialog', { name: 'Les brebis' })).toBeInTheDocument();
  });
});
