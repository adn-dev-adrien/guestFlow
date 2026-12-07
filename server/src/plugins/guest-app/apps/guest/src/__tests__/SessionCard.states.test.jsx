// specs/guest-app/guest-app-bath-session-access.md rules 9, 10, 11, 19 — « Ma séance » in the server's words: the resource, the hours, the state and its tone, the countdown, « Prolonger
// d'une heure » only while the server offers it, the itinerary; the home of « Mon bain » shows the card and the tiles, then the thank-you with its two actions once the window has closed.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SessionCard from '../components/SessionCard';
import { LODGING, baseRoutes, renderApp, stubApi } from './guestFixtures';

const CARD = {
  resourceName: 'Bain nordique',
  dayLabel: 'mar. 7 juil.',
  timeLabel: '19 h–21 h',
  people: 2,
  state: 'upcoming',
  stateLabel: 'À venir',
  countdown: { seconds: 8100, label: 'Dans 2 h 15' },
  extend: { offered: true, label: 'Prolonger d’une heure', until: 'jusqu’à 22 h', priceLabel: '45 €' },
  itinerary: {
    eyebrow: 'Itinéraire', title: 'Venir au domaine', detail: 'Domaine Solio', action: 'Ouvrir l’itinéraire', links: { google: 'https://www.google.com/maps/dir/?api=1&destination=1,2', googleApp: 'x', appleApp: 'y' },
  },
};

describe('SessionCard', () => {
  it('rule 10: the resource, the day, the hours, the party, the state and the countdown are the server’s', () => {
    render(<SessionCard card={CARD} onExtend={() => {}} />);
    expect(screen.getByText('Bain nordique')).toBeInTheDocument();
    expect(screen.getByText('mar. 7 juil. · 19 h–21 h · 2 pers.')).toBeInTheDocument();
    expect(screen.getByText('À venir')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('Dans 2 h 15');
    expect(screen.getByRole('link', { name: 'Ouvrir l’itinéraire' })).toHaveAttribute('href', CARD.itinerary.links.google);
  });

  it('rule 19: « Prolonger d’une heure » carries its end and its price and opens the sheet; it is absent when the server does not offer it', () => {
    const onExtend = vi.fn();
    const { rerender } = render(<SessionCard card={CARD} onExtend={onExtend} />);
    const button = screen.getByRole('button', { name: /Prolonger d’une heure/ });
    expect(button).toHaveTextContent('jusqu’à 22 h');
    expect(button).toHaveTextContent('45 €');
    fireEvent.click(button);
    expect(onExtend).toHaveBeenCalledTimes(1);
    rerender(<SessionCard card={{ ...CARD, extend: { offered: false, reason: 'NEXT_HOUR_TAKEN' }, itinerary: undefined, countdown: undefined, state: 'running', stateLabel: 'En cours' }} onExtend={onExtend} />);
    expect(screen.queryByRole('button', { name: /Prolonger/ })).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('En cours')).toBeInTheDocument();
  });
});

const ME_SESSION = {
  kind: 'session',
  mode: 'session',
  appName: 'Domaine Solio',
  lodging: { id: -5, name: 'Bain nordique', slug: '' },
  language: 'fr',
  tiles: [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'booklet', label: 'Infos pratiques', order: 1 }],
  guest: { firstName: 'Marie' },
  session: { ...CARD, state: 'running', stateLabel: 'En cours', countdown: undefined },
};
const SESSION_LODGING = { ...LODGING, name: 'Bain nordique', modules: [{ key: 'session', label: 'Ma séance', order: 0 }, { key: 'shop', label: 'Boutique', order: 1 }, { key: 'booklet', label: 'Infos pratiques', order: 2 }, { key: 'orders', label: 'Commandes', order: 3 }], wifi: undefined };

describe('the home of « Mon bain »', () => {
  it('rule 9: « Ma séance » and the tiles of the space — no wifi, no stay card, and « Commandes » rather than « Ma note »', async () => {
    stubApi(baseRoutes({ 'GET /me': ME_SESSION, 'GET /lodging': SESSION_LODGING, 'GET /me/session': ME_SESSION.session }));
    renderApp('/');
    expect(await screen.findByText('Bain nordique', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText('En cours')).toBeInTheDocument();
    expect(screen.getByText('Bonjour Marie')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Boutique' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Wifi')).toBeNull();
    expect(screen.queryByText('Ma note')).toBeNull();
    expect(screen.getAllByText('Commandes').length).toBeGreaterThan(0);
  });

  it('rule 11: once the window has closed — the thank-you and two actions; an action without an address is not drawn', async () => {
    const ended = {
      ...ME_SESSION, mode: 'ended', ended: { thanks: 'Merci pour votre passage au Domaine Solio. Revenez quand vous voulez, nous serons ravis de vous retrouver.', actions: [{ key: 'gift', label: 'Offrir un bon cadeau', url: 'https://site.example.test/bons' }] },
    };
    stubApi(baseRoutes({ 'GET /me': ended, 'GET /lodging': SESSION_LODGING, 'GET /me/session': { ...CARD, state: 'over', stateLabel: 'Terminée', extend: { offered: false }, countdown: undefined } }));
    renderApp('/');
    expect(await screen.findByText(/Merci pour votre passage au Domaine Solio/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Offrir un bon cadeau' })).toHaveAttribute('href', 'https://site.example.test/bons');
    expect(screen.queryByRole('link', { name: 'Réserver une autre séance' })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Prolonger/ })).toBeNull());
  });
});
