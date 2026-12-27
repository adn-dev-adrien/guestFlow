// specs/guest-app/guest-app-feedback-4-14.md rules 9c-9d — once the stay window has closed the home reads the farewell, on a card above a still, blurred, inert
// copy of the home, with one action « Ouvrir le livret » and no tab bar.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, baseRoutes, renderApp, stubApi } from './guestFixtures';

const VISITOR = { mode: 'visitor', appName: 'Domaine Solio', lodging: { id: 1, name: 'La Granja', slug: 'la-granja' }, language: 'fr', tiles: [{ key: 'wifi', label: 'Wifi', order: 0 }, { key: 'booklet', label: 'Livret', order: 1 }], welcome: 'Bienvenue à La Granja' };
const VISITOR_LODGING = { ...LODGING, modules: [{ key: 'wifi', label: 'Wifi', order: 0 }, { key: 'booklet', label: 'Livret', order: 1 }] };

function ended(over = {}) {
  window.localStorage.setItem('gf-guest', JSON.stringify({ ended: true }));
  return stubApi(baseRoutes({ 'GET /me': VISITOR, 'GET /lodging': VISITOR_LODGING, ...over }));
}

afterEach(() => vi.unstubAllGlobals());

describe('the home — the farewell', () => {
  it('rule 9c: the thanks and the booklet note, in the operator\'s words; the old sentence is gone', async () => {
    ended();
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Merci pour votre séjour au Domaine Solio.' })).toBeInTheDocument();
    expect(screen.getByText('Revenez quand vous voulez, nous serons ravis de vous retrouver.')).toBeInTheDocument();
    expect(screen.getByText('Le livret reste disponible.')).toBeInTheDocument();
    expect(screen.queryByText(/Bon retour chez vous/)).toBeNull();
  });

  it('rule 9d: behind the card a still copy of the home — hero, stay card, tiles — hidden from assistive technology and inert', async () => {
    ended();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Merci pour votre séjour au Domaine Solio.' });
    const still = document.querySelector('.endedhome .still');
    expect(still).toHaveAttribute('aria-hidden', 'true');
    expect(still).toHaveAttribute('inert');
    expect(still.querySelector('.hero')).not.toBeNull();
    expect(still.querySelector('.stay')).not.toBeNull();
    expect(within(still).getAllByText(/Wifi|Livret/).length).toBeGreaterThan(0);
  });

  it('rule 9d: one action, « Ouvrir le livret », opens the booklet', async () => {
    ended();
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ouvrir le livret' }));
    expect(await screen.findByRole('heading', { name: /livret/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Merci pour votre séjour au Domaine Solio.' })).toBeNull();
  });

  it('rule 9d: no tab bar and no rail on that screen', async () => {
    ended();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Merci pour votre séjour au Domaine Solio.' });
    expect(document.querySelector('.tabbar')).toBeNull();
    expect(document.querySelector('.rail')).toBeNull();
  });

  it('in English', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ ended: true, lang: 'en' }));
    stubApi(baseRoutes({ 'GET /me': { ...VISITOR, language: 'en' }, 'GET /lodging': VISITOR_LODGING }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Thank you for staying at Domaine Solio.' })).toBeInTheDocument();
    expect(screen.getByText('The guide is still available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the guide' })).toBeInTheDocument();
  });
});
