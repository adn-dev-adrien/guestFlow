// specs/guest-app/guest-app-studio-subject-interface.md rules 18-23 — the phone frame draws the preview MODEL GuestFlow answers with the guest app's own components:
// the card slot is `StayCard` or `SessionCard` by `card.kind`, the tiles and tabs are the model's, nothing is a sample of the Studio's; a frame of another build than
// the Studio reloads itself (rule 23).
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PreviewApp, { BUILD_ID, MESSAGE_SOURCE, frame } from '../preview/PreviewApp';

const TABS = [{ key: 'home', label: 'Accueil', icon: 'home' }, { key: 'booklet', label: 'Livret', icon: 'booklet' }];
const home = (card, over = {}) => ({
  kind: 'home',
  appName: 'Domaine Solio',
  brand: { title: 'Domaine Solio', sub: 'Mon séjour' },
  hero: { url: null },
  eyebrow: 'La Granja',
  greeting: 'Bonjour Marie',
  card,
  tiles: [{ key: 'wifi', label: 'Wifi', icon: 'wifi', external: false }, { key: 'booklet', label: 'Livret', icon: 'booklet', external: false }],
  tabs: TABS,
  activeTab: 'home',
  emptyLabel: 'Aucune tuile sur l’accueil de ce logement.',
  caption: '',
  ...over,
});
const STAY = { kind: 'stay', datesLabel: '6 → 9 nov.', partyLabel: '4 personnes', statusLine: 'Jour 2 sur 3', nights: { done: 2, total: 3 }, progressLabel: 'Nuit 2 sur 3' };
const SESSION = {
  kind: 'session', resourceName: 'Bain nordique', dayLabel: 'sam. 13 déc.', timeLabel: '19:00–21:00', people: 4, state: 'upcoming', stateLabel: 'À venir', countdown: { label: 'Dans 2 h 15', seconds: 8100 },
};

const send = (model, over = {}) => act(() => {
  window.dispatchEvent(new MessageEvent('message', {
    data: {
      source: MESSAGE_SOURCE, build: BUILD_ID, model, lang: 'fr', night: false, ...over,
    },
    origin: window.location.origin,
  }));
});

afterEach(() => { window.sessionStorage.clear(); });

describe('PreviewApp — the home model (rules 18-22)', () => {
  it('a stay card draws the StayCard on the model\'s own sample, the model\'s brand, greeting and tiles', () => {
    const { container } = render(<PreviewApp />);
    send(home(STAY));
    expect(screen.getByText('6 → 9 nov.')).toBeInTheDocument();
    expect(screen.getByText('4 personnes')).toBeInTheDocument();
    expect(screen.getByText('Jour 2 sur 3')).toBeInTheDocument();
    expect(screen.getByText('Mon séjour')).toBeInTheDocument();
    expect(screen.getByText('Bonjour Marie')).toBeInTheDocument();
    expect([...container.querySelectorAll('.tiles .tile')].map((el) => el.textContent.trim())).toEqual(['Wifi', 'Livret']);
    expect(screen.queryByRole('region', { name: 'Ma séance' })).toBeNull();
  });

  it('a session card draws the SessionCard, « Ma séance », on the model\'s sample', () => {
    render(<PreviewApp />);
    send(home(SESSION, { brand: { title: 'Domaine Solio', sub: 'Mon bain' }, eyebrow: 'Bain nordique' }));
    const card = screen.getByRole('region', { name: 'Ma séance' });
    expect(card).toHaveTextContent('Ma séance');
    expect(card).not.toHaveTextContent('Bain nordique');
    expect(screen.getAllByText('Bain nordique'), 'the bath name is the hero eyebrow, said once').toHaveLength(1);
    expect(card).toHaveTextContent('sam. 13 déc. · 19:00–21:00 · 4 pers.');
    expect(card).toHaveTextContent('À venir');
    expect(card).toHaveTextContent('Dans 2 h 15');
    expect(screen.queryByText('Jour 2 sur 3')).toBeNull();
  });

  it('draws the card in English when the message says so, and the empty label when no tile is shown', () => {
    render(<PreviewApp />);
    send(home({ ...SESSION, dayLabel: 'Sat 13 Dec', stateLabel: 'Upcoming' }, { tiles: [], emptyLabel: 'No tile on this home.' }), { lang: 'en' });
    expect(screen.getByRole('region', { name: 'My session' })).toHaveTextContent('Sat 13 Dec · 19:00–21:00 · 4 guests');
    expect(screen.getByText('No tile on this home.')).toBeInTheDocument();
  });

  it('the tab bar is the model\'s, the active tab marked', () => {
    const { container } = render(<PreviewApp />);
    send(home(STAY));
    const tabs = [...container.querySelectorAll('.tabbar .tab')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Accueil', 'Livret']);
    expect(tabs[0]).toHaveAttribute('aria-current', 'page');
  });

  it('six tiles are the grid, seven the endless row, as guests get it', () => {
    const tile = (n) => ({ key: `t${n}`, label: `T${n}`, icon: 'info', external: false });
    const { container } = render(<PreviewApp />);
    send(home(STAY, { tiles: [1, 2, 3, 4, 5, 6].map(tile) }));
    expect(container.querySelector('.tiles.n6')).not.toBeNull();
    send(home(STAY, { tiles: [1, 2, 3, 4, 5, 6, 7].map(tile) }));
    expect(container.querySelector('.tiles.loop')).not.toBeNull();
  });

  it('draws the chosen photo in the hero', () => {
    const { container } = render(<PreviewApp />);
    send(home(STAY, { hero: { url: '/uploads/bain-800.jpg' } }));
    expect(container.innerHTML).toContain('/uploads/bain-800.jpg');
  });
});

describe('PreviewApp — the page, shop and smartHome models', () => {
  it('a page without a choice says so; a shop lists its categories; a model of a kind this build does not know draws nothing', () => {
    const { container } = render(<PreviewApp />);
    send({
      kind: 'page', eyebrow: 'La Granja', page: null, nextTitle: null, emptyLabel: 'Aucune page choisie.', tabs: TABS, activeTab: 'booklet',
    });
    expect(screen.getByText('Aucune page choisie.')).toBeInTheDocument();
    send({
      kind: 'shop', title: 'La boutique', categories: [{ name: 'Boissons', items: [{ kind: 'option', id: 1, title: 'Cidre', priceLabel: '4,50 €', priceUnitLabel: null, included: false, imageUrl: null, needsStaff: false, soldOut: false }] }], emptyLabel: 'Rien', tabs: TABS, activeTab: 'shop',
    });
    expect(screen.getByRole('heading', { name: 'Boissons' })).toBeInTheDocument();
    expect(screen.getByText('Cidre')).toBeInTheDocument();
    send({ kind: 'hologram', tabs: [] });
    expect(container.querySelector('.scroll')).toBeNull();
  });
});

describe('PreviewApp — versioned with the Studio (rule 23)', () => {
  it('a message of another build reloads the frame before drawing, once per build', () => {
    const reload = vi.spyOn(frame, 'reload').mockImplementation(() => {});
    render(<PreviewApp />);
    send(home(STAY), { build: 'older-build' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('6 → 9 nov.')).toBeNull();
    send(home(STAY), { build: 'older-build' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a message of this build is drawn without a reload', () => {
    const reload = vi.spyOn(frame, 'reload').mockImplementation(() => {});
    render(<PreviewApp />);
    send(home(STAY));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText('6 → 9 nov.')).toBeInTheDocument();
  });
});

describe('PreviewApp — the estate card (guest-app-estate-map rule 23)', () => {
  it('draws the card with the guest\'s blocks and no tab bar', () => {
    render(<PreviewApp />);
    send({ kind: 'estate', tabs: [], card: { title: 'Les brebis', teaser: 'Le troupeau', cover: null, blocks: [{ type: 'portraits', items: [{ name: 'Pâquerette', image: { url: '/p.webp', sizes: {} } }] }] } });
    expect(screen.getByRole('heading', { name: 'Les brebis' })).toBeInTheDocument();
    expect(screen.getByText('Pâquerette')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
