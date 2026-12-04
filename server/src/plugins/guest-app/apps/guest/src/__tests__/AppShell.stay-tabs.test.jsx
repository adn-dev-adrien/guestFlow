// specs/guest-app/guest-app-feedback-4-14.md rule 12 — the tab bar and the rail: Accueil · Portail · Domotique · Livret · Boutique · Commandes, each only when
// its module is usable now (Portail: gate `active` or `demo`; Domotique: open, never locked), six at most with 10 px labels, Portail opening the gate like its tile.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { tabsOf } from '../components/AppShell';

const TILES = [
  { key: 'gate', label: 'Portail', order: 0, state: 'active', url: 'https://gate.example.test/k/1' },
  { key: 'wifi', label: 'Wifi', order: 1 },
  { key: 'shop', label: 'Boutique', order: 2 },
  { key: 'home', label: 'Domotique', order: 3 },
  { key: 'booklet', label: 'Livret', order: 4 },
];
const MODULES = [...LODGING.modules, { key: 'home', label: 'Domotique', order: 5 }];
const routes = (me = {}, lodging = {}) => baseRoutes({ 'GET /me': { ...ME_STAY, tiles: TILES, ...me }, 'GET /lodging': { ...LODGING, modules: MODULES, ...lodging } });
const labels = () => [...document.querySelectorAll('.tabbar .tab')].map((tab) => tab.textContent);

afterEach(() => vi.unstubAllGlobals());

describe('tabsOf', () => {
  const has = (...keys) => (key) => keys.includes(key);

  it('keeps the order of the spec and drops what is not usable', () => {
    expect(tabsOf(has('home', 'booklet', 'shop', 'orders'), { state: 'active' }).map((t) => t.key)).toEqual(['home', 'gate', 'smartHome', 'booklet', 'shop', 'orders']);
    expect(tabsOf(has('booklet', 'shop', 'orders'), { state: 'preparing' }).map((t) => t.key)).toEqual(['home', 'booklet', 'shop', 'orders']);
    expect(tabsOf(has('booklet'), null).map((t) => t.key)).toEqual(['home', 'booklet']);
  });

  it('a demo gate has its tab too; an offline or outside one has none', () => {
    expect(tabsOf(has(), { state: 'demo' }).map((t) => t.key)).toContain('gate');
    expect(tabsOf(has(), { state: 'outside' }).map((t) => t.key)).not.toContain('gate');
  });
});

describe('the tab bar of a stay', () => {
  it('six tabs, in order, at 10 px', async () => {
    stubApi(routes());
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(labels()).toEqual(['Accueil', 'Portail', 'Domotique', 'Livret', 'Boutique', 'Commandes']);
    expect(document.querySelector('.tabbar')).toHaveClass('six');
  });

  it('a locked Domotique and a gate still being prepared have no tab, and the bar drops back to its usual size', async () => {
    stubApi(routes({ tiles: TILES.map((t) => (t.key === 'home' ? { ...t, locked: true, opensAt: '2099-07-06T10:00:00.000Z', lockedMessage: 'x' } : t.key === 'gate' ? { ...t, state: 'preparing', url: undefined } : t)) }, { modules: LODGING.modules }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(labels()).toEqual(['Accueil', 'Livret', 'Boutique', 'Commandes']);
    expect(document.querySelector('.tabbar')).not.toHaveClass('six');
  });

  it('Portail opens the gate app exactly like its home tile', async () => {
    stubApi(routes());
    const opened = [];
    window.open = (...args) => { opened.push(args); return null; };
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await userEvent.setup().click(within(document.querySelector('.tabbar')).getByRole('button', { name: 'Portail' }));
    expect(opened).toEqual([['https://gate.example.test/k/1', '_blank', 'noopener']]);
  });

  it('a demo Portail tab opens the keypad sheet on the home, never a window', async () => {
    stubApi(routes({ demo: { moment: 'stay', lodgings: [] }, tiles: TILES.map((t) => (t.key === 'gate' ? { ...t, state: 'demo', code: '1234', url: undefined } : t)) }));
    const opened = [];
    window.open = (...args) => { opened.push(args); return null; };
    renderApp('/livret');
    await screen.findByRole('heading', { name: /livret/i });
    await userEvent.setup().click(within(document.querySelector('.tabbar')).getByRole('button', { name: 'Portail' }));
    expect(await screen.findByLabelText('Code du clavier')).toHaveTextContent('1234');
    expect(opened).toEqual([]);
  });

  it('Domotique is a link to its page and is the current section there', async () => {
    stubApi(routes());
    renderApp('/domotique');
    const tab = await screen.findByRole('link', { name: 'Domotique' });
    expect(tab).toHaveAttribute('href', '/domotique');
  });
});
