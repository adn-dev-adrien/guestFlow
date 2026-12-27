// specs/guest-app/guest-app-bath-session-access.md rules 9bis and 11 (amended 2026-12-09, Adrien) — the ended screen of « Mon bain » behaves like the lodgings' farewell:
// no tab bar and no rail, and a third button « Ouvrir le livret » opens the booklet when the space's booklet module is on.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { BATH_LODGING, demoBathMe } from './demoBathFixtures';

const ENDED = {
  thanks: 'Merci pour votre passage au Domaine Solio.',
  actions: [{ key: 'gift', label: 'Offrir un bon cadeau', url: 'https://site.example.test/bons' }, { key: 'book', label: 'Réserver une autre séance', url: 'https://site.example.test/bain' }],
};
const lodgingWith = (keys) => ({ ...BATH_LODGING, modules: keys.map((key, order) => ({ key, label: key, order })) });
const routes = (keys) => baseRoutes({
  'GET /me': demoBathMe({ demo: undefined, mode: 'ended', ended: ENDED, session: undefined }),
  'GET /lodging': lodgingWith(keys),
  'GET /booklet': { version: 1, pages: [{ slug: 'venir', title: 'Comment venir', cover: null }] },
});
const wide = () => {
  window.matchMedia = vi.fn((query) => ({ matches: query.includes('900'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
};

afterEach(() => { delete window.matchMedia; vi.unstubAllGlobals(); });

describe('« Mon bain » ended screen', () => {
  it('has no tab bar on a phone', async () => {
    stubApi(routes(['session', 'booklet']));
    renderApp('/');
    await screen.findByText('Merci pour votre passage au Domaine Solio.');
    expect(document.querySelector('.tabbar')).toBeNull();
  });

  it('has no rail on a wide screen', async () => {
    wide();
    stubApi(routes(['session', 'booklet']));
    renderApp('/');
    await screen.findByText('Merci pour votre passage au Domaine Solio.');
    expect(document.querySelector('.rail')).toBeNull();
    expect(document.querySelector('.shell')).toHaveClass('bare');
  });

  it('shows « Ouvrir le livret » next to the two actions when the booklet is active, and it opens the booklet', async () => {
    stubApi(routes(['session', 'booklet']));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ouvrir le livret' }));
    expect(await screen.findByText('Comment venir')).toBeInTheDocument();
    expect(screen.queryByText('Merci pour votre passage au Domaine Solio.')).toBeNull();
  });

  it('has no « Ouvrir le livret » button without the booklet module', async () => {
    stubApi(routes(['session']));
    renderApp('/');
    await screen.findByText('Merci pour votre passage au Domaine Solio.');
    expect(screen.getByRole('link', { name: 'Offrir un bon cadeau' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ouvrir le livret' })).toBeNull();
  });
});
