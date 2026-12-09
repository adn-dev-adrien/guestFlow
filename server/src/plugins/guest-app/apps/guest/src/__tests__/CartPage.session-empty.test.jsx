// specs/guest-app/guest-app-bath-session-access.md rule 18 (loop December R2, guest-app-bath-demo-6c) — the empty cart of « Mon bain » never suggests a nordic bath: its shop sells drinks and estate products.
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, SHOP, baseRoutes, renderApp, stubApi } from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const ME = {
  kind: 'session', mode: 'session', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', tiles: [{ key: 'shop', label: 'Boutique', order: 0 }], guest: { firstName: 'Marie' },
  session: { startsAt: '2099-07-07T19:00:00+02:00', resourceName: 'Bain nordique', dayLabel: 'mar. 7 juil.', timeLabel: '19 h–21 h', state: 'running', stateLabel: 'En cours', extend: { offered: false } },
};

describe('cart — empty, « Mon bain »', () => {
  it('rule 18: says drinks and estate products, no bath', async () => {
    stubApi(baseRoutes({
      'GET /me': ME,
      'GET /lodging': { ...LODGING, modules: [{ key: 'shop', label: 'Boutique', order: 0 }] },
      'GET /shop': { ...SHOP, orderCollection: 'session', noteLabel: 'Régler sur place' },
    }));
    renderApp('/panier');
    expect(await screen.findByText('Boissons, produits du domaine…')).toBeInTheDocument();
    expect(document.body.textContent.includes('bain nordique…')).toBe(false);
  });
});
