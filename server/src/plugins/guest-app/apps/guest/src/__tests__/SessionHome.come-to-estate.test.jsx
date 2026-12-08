// specs/guest-app/guest-app-bath-session-access.md rule 10bis — « Venir au domaine » on the home of « Mon bain »: under « Ma séance » when the server sends it, absent otherwise, never in the ended mode.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { BATH_LODGING, CARD, demoBathMe } from './demoBathFixtures';

const ESTATE = {
  eyebrow: 'Itinéraire',
  title: 'Venir au domaine',
  detail: 'Domaine Solio',
  action: 'Ouvrir l’itinéraire',
  links: { google: 'https://www.google.com/maps/dir/?api=1&destination=1,2', googleApp: 'comgooglemaps://?daddr=1,2', appleApp: 'maps://?daddr=1,2' },
};

const routes = (me, card = CARD) => baseRoutes({ 'GET /me': me, 'GET /lodging': BATH_LODGING, 'GET /me/session': card });
const withEstate = { ...CARD, comeToEstate: ESTATE };

describe('SessionHome « Venir au domaine » (rule 10bis)', () => {
  it('shows the server’s card right under « Ma séance », its link the server’s Google link', async () => {
    stubApi(routes(demoBathMe({ demo: undefined, session: withEstate }), withEstate));
    renderApp('/');
    expect(await screen.findByText('Venir au domaine')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ouvrir l’itinéraire' })).toHaveAttribute('href', ESTATE.links.google);
    const session = screen.getByText(/15 h–17 h/).closest('section');
    expect(session.nextElementSibling).toHaveTextContent('Venir au domaine');
  });

  it('is absent when the server sends none', async () => {
    stubApi(routes(demoBathMe({ demo: undefined })));
    renderApp('/');
    expect(await screen.findByText(/15 h–17 h/)).toBeInTheDocument();
    expect(screen.queryByText('Venir au domaine')).toBeNull();
  });

  it('leaves once the minute’s read of « Ma séance » no longer carries it, the app left open', async () => {
    stubApi(routes(demoBathMe({ demo: undefined, session: withEstate }), CARD));
    renderApp('/');
    expect(await screen.findByText(/15 h–17 h/)).toBeInTheDocument();
    await screen.findByText(/15 h–17 h/);
    await new Promise((r) => { setTimeout(r, 50); });
    expect(screen.queryByText('Venir au domaine')).toBeNull();
  });

  it('is not drawn in the ended mode', async () => {
    const ended = { thanks: 'Merci pour votre passage au Domaine Solio.', actions: [] };
    stubApi(routes(demoBathMe({
      demo: undefined, mode: 'ended', ended, session: undefined,
    })));
    renderApp('/');
    expect(await screen.findByText('Merci pour votre passage au Domaine Solio.')).toBeInTheDocument();
    expect(screen.queryByText('Venir au domaine')).toBeNull();
  });
});
