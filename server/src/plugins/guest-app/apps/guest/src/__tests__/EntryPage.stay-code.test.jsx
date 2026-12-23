// specs/platforms/airbnb-scheduled-messages.md rules 1-3 — `/a/:code` swaps a platform's confirmation code for the stay's own link and opens it;
// an unknown code reads « Ce code n’est pas reconnu »; a code no stay names yet reads « Votre séjour se prépare » and « Réessayer » asks again.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const SESSION = { 'POST /sessions': { mode: 'stay', lodging: ME_STAY.lodging } };

describe('the confirmation-code link', () => {
  it('opens the stay through its own link', async () => {
    const { calls } = stubApi(baseRoutes({ ...SESSION, 'POST /stay-code': { stayToken: 'tok-1' } }));
    renderApp('/a/HMTEST1234');
    await screen.findByText(ME_STAY.lodging.name, { exact: false });
    expect(calls.find((c) => c.path === '/stay-code').body).toEqual({ code: 'HMTEST1234' });
    expect(calls.find((c) => c.path === '/sessions').body).toEqual({ stayToken: 'tok-1' });
  });

  it('an unknown code says « Ce code n’est pas reconnu » and offers to find the stay', async () => {
    stubApi(baseRoutes({ 'POST /stay-code': { status: 404, error: { code: 'CODE_NOT_FOUND', message: 'Ce code n’est pas reconnu.' } } }));
    renderApp('/a/HMTEST1234');
    expect(await screen.findByRole('heading', { name: 'Ce code n’est pas reconnu.' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retrouver mon séjour' })).toBeInTheDocument();
  });

  it('a code not read yet says « Votre séjour se prépare »; « Réessayer » asks again and opens the stay once it is known', async () => {
    let asked = 0;
    const { calls } = stubApi(baseRoutes({
      ...SESSION,
      'POST /stay-code': () => {
        asked += 1;
        return asked === 1
          ? { status: 404, error: { code: 'STAY_PENDING', message: 'Votre séjour se prépare. Le lien s’ouvrira dans quelques minutes.' } }
          : { stayToken: 'tok-1' };
      },
    }));
    renderApp('/a/HMTEST1234');
    expect(await screen.findByRole('heading', { name: 'Votre séjour se prépare.' })).toBeInTheDocument();
    expect(screen.getByText('Le lien s’ouvrira dans quelques minutes.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/sessions')).toBe(true));
    expect(asked).toBe(2);
  });

  it('without network the page stays on « Réessayer »', async () => {
    stubApi(baseRoutes({ 'POST /stay-code': OFFLINE }));
    renderApp('/a/HMTEST1234');
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});
