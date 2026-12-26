// specs/guest-app/guest-app.md rule 120 (loop December 3, guest-stay-6, genericity-2) — a stay link that no longer opens is answered in a mail
// reader's words (no QR to scan: the guest is not at the lodging); the poster's code keeps the QR sentence; a platform code typed in lower case
// is read in upper case; the opening screen names the establishment the server names and shows no bundled photo.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

const NO_SESSION = { status: 401, error: { code: 'SESSION_EXPIRED', message: 'Session expirée.' } };
const NOT_FOUND = { status: 404, error: { code: 'CODE_NOT_FOUND', message: 'Ce code n’est pas reconnu.' } };

afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); });

describe('the entry — a link that does not open', () => {
  it('a dead stay link says the link is no longer valid and asks for no QR', async () => {
    stubApi(baseRoutes({ 'POST /sessions': NOT_FOUND, 'GET /me': NO_SESSION }));
    renderApp('/s/dead-token');
    expect(await screen.findByRole('heading', { name: 'Ce lien n’est plus valable.' })).toBeInTheDocument();
    expect(screen.getByText('Retrouvez votre séjour avec votre nom et votre numéro de réservation.')).toBeInTheDocument();
    expect(screen.queryByText(/Scannez le QR/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Retrouver mon séjour' })).toBeInTheDocument();
  });

  it('a lodging poster code that is unknown keeps the QR sentence', async () => {
    stubApi(baseRoutes({ 'POST /sessions': NOT_FOUND, 'GET /me': NO_SESSION }));
    renderApp('/l/BADCODE');
    expect(await screen.findByRole('heading', { name: 'Ce code n’est pas reconnu.' })).toBeInTheDocument();
    expect(screen.getByText(/Scannez le QR/)).toBeInTheDocument();
  });

  it('a platform code typed in lower case is sent in upper case', async () => {
    const { calls } = stubApi(baseRoutes({ 'POST /stay-code': NOT_FOUND, 'GET /me': NO_SESSION }));
    renderApp('/a/hmtest1234');
    await screen.findByRole('heading', { name: 'Ce code n’est pas reconnu.' });
    expect(calls.find((c) => c.path === '/stay-code').body).toEqual({ code: 'HMTEST1234' });
  });

  it('the opening screen carries the establishment\'s name from the install manifest, and no bundled photo', async () => {
    const { fetchStub } = stubApi(baseRoutes({ 'POST /sessions': () => new Promise(() => {}), 'GET /me': NO_SESSION }));
    // The manifest is not enveloped like the app's own answers.
    vi.stubGlobal('fetch', (url, init) => (String(url).endsWith('/manifest.webmanifest') ? Promise.resolve({ ok: true, json: () => Promise.resolve({ name: 'Riverside Cabins' }) }) : fetchStub(url, init)));
    renderApp('/s/token');
    await waitFor(() => expect(document.querySelector('.hero .eb')).toHaveTextContent('Riverside Cabins'));
    expect(document.querySelector('.hero img')).toBeNull();
  });
});
