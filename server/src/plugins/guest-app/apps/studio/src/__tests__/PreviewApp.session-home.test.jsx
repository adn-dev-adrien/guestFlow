// specs/guest-app/guest-app-studio-bath-as-lodging.md rule 4 — the phone frame draws the « Mon bain » home with the guest app's own components: the
// hero with the chosen photo, « Ma séance » on a sample session, and only the tiles switched on, in their order (the gate, the shop, the booklet, the contacts).
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PreviewApp, { MESSAGE_SOURCE } from '../preview/PreviewApp';
import { sessionHomeView } from '../utils/previewViews';

const MODULES = [
  { key: 'session', on: true }, { key: 'shop', on: true }, { key: 'gate', on: true }, { key: 'booklet', on: false }, { key: 'orders', on: true }, { key: 'contacts', on: true },
];
const MEDIA = [{ id: 9, url: '/uploads/bain.jpg', sizes: { 800: '/uploads/bain-800.jpg' } }];
const send = (data) => act(() => { window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin })); });
const draw = (view, lang = 'fr') => { const out = render(<PreviewApp />); send({ ...view, lang, night: false, source: MESSAGE_SOURCE }); return out; };

describe('sessionHomeView', () => {
  it('keeps the tiles switched on in their order, never the card or the tab', () => {
    const view = sessionHomeView({ name: 'Bain nordique', modules: MODULES, heroMediaId: null, lang: 'fr' });
    expect(view.tiles.map((t) => [t.key, t.label])).toEqual([['shop', 'Boutique'], ['gate', 'Portail'], ['contacts', 'Urgences & contacts']]);
    expect(view.modules).toEqual(['session', 'shop', 'gate', 'orders', 'contacts']);
  });

  it('resolves the chosen photo and builds the sample session', () => {
    const view = sessionHomeView({ name: 'Bain nordique', modules: MODULES, heroMediaId: 9, media: MEDIA, lang: 'fr' });
    expect(view.heroUrl).toBe('/uploads/bain-800.jpg');
    expect(view.session).toMatchObject({ resourceName: 'Bain nordique', timeLabel: '19:00–21:00', people: 4, stateLabel: 'À venir', countdown: { label: 'Dans 2 h 15' } });
  });
});

describe('PreviewApp — the sessionHome view', () => {
  it('draws the card on the sample session, in French', () => {
    draw(sessionHomeView({ name: 'Bain nordique', modules: MODULES, heroMediaId: null, lang: 'fr' }));
    const card = screen.getByRole('region', { name: 'Ma séance' });
    expect(card).toHaveTextContent('Bain nordique');
    expect(card).toHaveTextContent('sam. 13 déc. · 19:00–21:00 · 4 pers.');
    expect(card).toHaveTextContent('À venir');
    expect(card).toHaveTextContent('Dans 2 h 15');
  });

  it('draws the tiles switched on, in order, and none for a module that is off', () => {
    const { container } = draw(sessionHomeView({ name: 'Bain nordique', modules: MODULES, heroMediaId: null, lang: 'fr' }));
    const labels = [...container.querySelectorAll('.tiles .tile')].map((el) => el.textContent.trim());
    expect(labels).toEqual(['Boutique', 'Portail', 'Urgences & contacts']);
  });

  it('draws the chosen photo in the hero', () => {
    const { container } = draw(sessionHomeView({ name: 'Bain nordique', modules: MODULES, heroMediaId: 9, media: MEDIA, lang: 'fr' }));
    expect(container.innerHTML).toContain('/uploads/bain-800.jpg');
  });

  it('draws the card in English', () => {
    draw(sessionHomeView({ name: 'Nordic bath', modules: MODULES, heroMediaId: null, lang: 'en' }), 'en');
    const card = screen.getByRole('region', { name: 'My session' });
    expect(card).toHaveTextContent('Sat 13 Dec · 19:00–21:00 · 4 guests');
    expect(card).toHaveTextContent('Upcoming');
  });
});
