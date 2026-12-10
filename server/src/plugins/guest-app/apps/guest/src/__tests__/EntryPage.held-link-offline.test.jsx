// specs/guest-app/guest-app-come-to-estate.md rule 19 (loop December 2 round 2, guest-app-maps-sw-c2) — a link the device already OPENED (not merely stored), reopened without network, opens the home from
// the worker's cached /me (the J-2 e-mail's « Venir au domaine » card included); a link the device does not hold keeps « Réessayer ».
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { ME_STAY, OFFLINE, baseRoutes, stubApi } from './guestFixtures';

const ESTATE = {
  eyebrow: 'Itinéraire', title: 'Venir au domaine', detail: 'Domaine Solio, Satillieu', action: 'Ouvrir l’itinéraire',
  links: { google: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6&travelmode=driving', googleApp: 'comgooglemaps://?daddr=45.1,4.6', appleApp: 'maps://?daddr=45.1,4.6' },
};
const ME = { ...ME_STAY, comeToEstate: ESTATE };
const open = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const hold = (entries) => window.localStorage.setItem('gf-guest', JSON.stringify(entries));

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { window.history.pushState({}, '', '/'); delete Element.prototype.scrollIntoView; vi.unstubAllGlobals(); window.localStorage.clear(); });

describe('a link the device already opened, offline', () => {
  it('rule 19: the stay link opens the cached home on the card', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    expect(await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Réessayer/ })).toBeNull();
  });
  it('rule 19: the « Mon bain » and demo links of the device do the same', async () => {
    hold({ sessionToken: 'bain-1', openedLink: 'session:bain-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME_STAY }));
    open('/b/bain-1');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
  });
  it('rule 19: another stay link keeps « Réessayer »', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/other-token');
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });
  it('rule 19: a held link with nothing cached keeps « Réessayer »', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': OFFLINE }));
    open('/s/tok-1');
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });
  it('rule 19: a link stored by a failed offline try is not opened: « Réessayer » again, never the cached home of the other stay', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/tok-2');
    fireEvent.click(await screen.findByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bonjour Marie' })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink).toBe('stay:tok-2');
  });
  it('rule 19: once online, the link whose open failed offline is exchanged before the session is read', async () => {
    hold({ stayToken: 'tok-2', openedLink: 'stay:tok-1', pendingLink: 'stay:tok-2' });
    const { calls } = stubApi(baseRoutes({ 'POST /sessions': { ended: false }, 'GET /me': ME_STAY }));
    open('/');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).openedLink).toBe('stay:tok-2');
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink).toBeUndefined();
    expect(calls.findIndex((c) => c.path === '/sessions')).toBeLessThan(calls.findIndex((c) => c.path === '/me'));
  });
  it('rule 19: a guest holding a stay who scans a poster online exchanges only the poster, and sees the visitor mode', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1' });
    const { calls } = stubApi(baseRoutes({ 'POST /sessions': { ended: false }, 'GET /me': { mode: 'visitor', lodging: ME_STAY.lodging, language: 'fr', tiles: [{ key: 'booklet', label: 'Livret', order: 0 }], welcome: 'Bienvenue à La Granja' } }));
    open('/l/POSTER');
    expect(await screen.findByText('Bienvenue à La Granja')).toBeInTheDocument();
    const bodies = calls.filter((c) => c.path === '/sessions').map((c) => JSON.stringify(c.body));
    expect(bodies).toEqual([JSON.stringify({ lodgingCode: 'POSTER' })]);
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).openedLink).toBe('lodging:POSTER');
  });
  it('rule 19: a link whose open failed stays unheld across a reload: offline it keeps « Réessayer »', async () => {
    hold({ stayToken: 'tok-2', openedLink: 'stay:tok-1', pendingLink: 'stay:tok-2' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/tok-2');
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });
  it('rule 19: a pending stay link answered « ended » once online leaves the device marked ended', async () => {
    hold({ stayToken: 'tok-2', openedLink: 'stay:tok-1', pendingLink: 'stay:tok-2' });
    stubApi(baseRoutes({ 'POST /sessions': { ended: true }, 'GET /me': ME_STAY }));
    open('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).ended).toBe(true);
  });
  it('rule 19: a held link reopened offline goes home even while another link is pending', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1', pendingLink: 'lodging:POSTER', lodgingCode: 'POSTER' });
    const { calls } = stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    window.history.pushState({}, '', '/s/tok-1');
    open('/s/tok-1');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Réessayer/ })).toBeNull();
    expect(calls.filter((c) => c.path === '/sessions').map((c) => JSON.stringify(c.body))).toEqual([JSON.stringify({ stayToken: 'tok-1' })]);
  });
  it('rule 19: the pending link is dropped, so back online the held stay stays and the poster is never exchanged', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1', pendingLink: 'lodging:POSTER', lodgingCode: 'POSTER' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    window.history.pushState({}, '', '/s/tok-1');
    open('/s/tok-1');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink || null).toBeNull();
    cleanup();
    const { calls } = stubApi(baseRoutes({ 'POST /sessions': { ok: true }, 'GET /me': ME }));
    window.history.pushState({}, '', '/');
    open('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(calls.filter((c) => c.path === '/sessions').every((c) => !JSON.stringify(c.body).includes('POSTER'))).toBe(true);
  });
  it('rule 19 (devices from before the markers): a stored link opened before the markers existed is held, offline: its link and the icon open the cached home', async () => {
    hold({ stayToken: 'tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/tok-1?ouvrir=venir');
    expect(await screen.findByRole('link', { name: 'Ouvrir l’itinéraire' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Réessayer/ })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink).toBeUndefined();
    cleanup();
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    window.history.pushState({}, '', '/');
    open('/');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
  });
  it('rule 19 (devices from before the markers): the marker is written once; a later failed try is not re-marked', async () => {
    hold({ stayToken: 'tok-1' });
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME }));
    open('/s/tok-2');
    fireEvent.click(await screen.findByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink).toBe('stay:tok-2');
  });
  it('rule 19: a lookup opens a session that is none of the stored links: the stored link offline keeps « Réessayer »', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1', linkMarkers: true });
    stubApi(baseRoutes({ 'POST /sessions/lookup': { mode: 'stay', lodging: ME_STAY.lodging }, 'GET /me': ME_STAY }));
    open('/retrouver');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/nom/i), 'Audit');
    await user.type(screen.getByLabelText(/numéro/i), '4123456789');
    await user.click(screen.getByRole('button', { name: 'Accéder à mon séjour' }));
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem('gf-guest')).openedLink).toBe('lookup'));
    cleanup();
    stubApi(baseRoutes({ 'POST /sessions': OFFLINE, 'GET /me': ME_STAY }));
    window.history.pushState({}, '', '/s/tok-1');
    open('/s/tok-1');
    expect(await screen.findByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bonjour Marie' })).toBeNull();
  });
  it('rule 19: a pending link the server does not know once online is dropped, the held session is read', async () => {
    hold({ stayToken: 'tok-1', openedLink: 'stay:tok-1', linkMarkers: true, pendingLink: 'stay:tok-2' });
    stubApi(baseRoutes({ 'POST /sessions': { status: 404, error: { code: 'CODE_NOT_FOUND', message: 'Ce code n’est pas reconnu.' } }, 'GET /me': ME_STAY }));
    open('/');
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('gf-guest')).pendingLink).toBeUndefined();
  });
});
