// specs/guest-app/guest-app-come-to-estate.md rules 18-19 — `/s/:token?ouvrir=venir` opens the session, goes home on the « Venir au domaine » card (scrolled into view,
// focus on its link, highlighted), once; only the known value is honoured; the address bar ends at `/`; no card means a plain home; the offline « Réessayer » keeps the request.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { ME_STAY, OFFLINE, baseRoutes, stubApi } from './guestFixtures';

const ESTATE = {
  eyebrow: 'Itinéraire',
  title: 'Venir au domaine',
  detail: 'Domaine Solio, Satillieu',
  action: 'Ouvrir l’itinéraire',
  links: { google: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6&travelmode=driving', googleApp: 'comgooglemaps://?daddr=45.1,4.6', appleApp: 'maps://?daddr=45.1,4.6' },
};
const ME = { ...ME_STAY, comeToEstate: ESTATE };
const SESSION = { 'POST /sessions': { mode: 'stay', lodging: ME_STAY.lodging } };

let where = '';
let state = null;
function Probe() {
  const loc = useLocation();
  where = `${loc.pathname}${loc.search}`; state = loc.state;
  return null;
}
const open = (path) => render(<MemoryRouter initialEntries={[path]}><Probe /><App /></MemoryRouter>);

let scrollIntoView;
beforeEach(() => {
  scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  delete Element.prototype.scrollIntoView;
  delete window.matchMedia;
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('the J-2 e-mail route link', () => {
  it('lands on the card: scrolled to, focus on its link, highlighted, address bar at /', async () => {
    stubApi(baseRoutes({ ...SESSION, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    const link = await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' });
    await waitFor(() => expect(link).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    expect(link.closest('section')).toHaveClass('reveal');
    expect(where).toBe('/');
  });

  it('with reduced motion the scroll is not smooth', async () => {
    window.matchMedia = vi.fn((query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    stubApi(baseRoutes({ ...SESSION, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' }));
  });

  it('the highlight is brief', async () => {
    stubApi(baseRoutes({ ...SESSION, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    const section = (await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' })).closest('section');
    await waitFor(() => expect(section).toHaveClass('reveal'));
    await waitFor(() => expect(section).not.toHaveClass('reveal'), { timeout: 5000 });
  }, 10000);

  it('another value, or none, opens a plain home: no scroll, no focus on the card', async () => {
    stubApi(baseRoutes({ ...SESSION, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=reglages');
    const link = await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' });
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(link).not.toHaveFocus();
    expect(where).toBe('/');
  });

  it('without a card in /me the home is plain and shows no error', async () => {
    stubApi(baseRoutes({ ...SESSION }));
    open('/s/tok-1?ouvrir=venir');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(where).toBe('/');
  });

  it('is served once: a later read of /me that brings the card does not replay it', async () => {
    let me = ME_STAY;
    stubApi(baseRoutes({ ...SESSION, 'GET /me': () => me }));
    open('/s/tok-1?ouvrir=venir');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await waitFor(() => expect(where).toBe('/'));
    await waitFor(() => expect(state).toBe(null));
    me = ME;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const later = Date.now() + 61 * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('offline, « Réessayer » keeps the request and serves it once the network is back', async () => {
    let online = false;
    stubApi(baseRoutes({ 'POST /sessions': () => (online ? { mode: 'stay', lodging: ME_STAY.lodging } : OFFLINE), 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    const retry = await screen.findByRole('button', { name: /Réessayer/ });
    expect(scrollIntoView).not.toHaveBeenCalled();
    online = true;
    await userEvent.click(retry);
    const link = await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' });
    await waitFor(() => expect(link).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(where).toBe('/');
  });
});
