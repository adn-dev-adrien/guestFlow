// specs/guest-app/guest-app-come-to-estate.md rules 2, 7 — the home puts the « Venir au domaine » card under the arrival-time card and above the bath card,
// and draws nothing when `/me` carries no `comeToEstate`.
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { card as bathCard, meWith } from './bathPlanFixtures';
import { CARD_SAY, arrivalRoutes, meWithArrival } from './arrivalTimeFixtures';

afterEach(() => vi.unstubAllGlobals());

const ESTATE = {
  eyebrow: 'Itinéraire',
  title: 'Venir au domaine',
  detail: 'Domaine Solio, Satillieu',
  action: 'Ouvrir l’itinéraire',
  links: { google: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6&travelmode=driving', googleApp: 'comgooglemaps://?daddr=45.1,4.6', appleApp: 'maps://?daddr=45.1,4.6' },
};
const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('home — the « Venir au domaine » card', () => {
  it('sits under the stay card and the arrival-time card, above the bath card', async () => {
    stubApi(arrivalRoutes({ 'GET /me': meWithArrival(CARD_SAY, { comeToEstate: ESTATE, bath: meWith([bathCard()]).bath }) }));
    renderApp('/');
    const estate = (await screen.findByText('Venir au domaine')).closest('section');
    const arrival = screen.getByText('À quelle heure pensez-vous arriver ?').closest('section');
    const bath = screen.getByText('1 h offerte à programmer').closest('section');
    const stay = screen.getByText('Jour 2 sur 4').closest('section, div');
    expect(follows(stay, arrival)).toBe(true);
    expect(follows(arrival, estate)).toBe(true);
    expect(follows(estate, bath)).toBe(true);
    expect(screen.getByRole('link', { name: 'Ouvrir l’itinéraire' })).toHaveAttribute('href', ESTATE.links.google);
  });

  it('no field in /me, nothing on the home', async () => {
    stubApi(arrivalRoutes({ 'GET /me': meWithArrival(CARD_SAY) }));
    renderApp('/');
    await screen.findByText('À quelle heure pensez-vous arriver ?');
    expect(screen.queryByText('Venir au domaine')).toBeNull();
  });
});
