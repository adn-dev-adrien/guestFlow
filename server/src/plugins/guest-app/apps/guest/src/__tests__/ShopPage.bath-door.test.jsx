// specs/guest-app/guest-app-bath-home-scheduling.md rule 25 (loop December 3, guest-shop-6) — the shop's bath tile opens the one bath page (the home's « programmer »), which also asks the bathrobes.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  SHOP, baseRoutes, item, renderApp, stubApi,
} from './guestFixtures';

const BATH = item({
  kind: 'resource', id: 5, title: 'Bain nordique', scheduling: 'hourly', priceLabel: '30 €', maxQuantity: 3, equipment: { label: 'Peignoirs', max: 4, unitLabel: '8 €' },
});
const DAY = { date: '2099-07-07', label: 'mar 7', available: true, slots: [{ start: '10:00', end: '11:00', state: 'free', band: 'day', priceLabel: '30 €' }] };

describe('shop — the bath tile opens the bath page', () => {
  it('lands on the scheduling page, picks a slot, asks the bathrobes and sends them with the session', async () => {
    const quotes = [];
    stubApi(baseRoutes({
      'GET /shop': { ...SHOP, categories: [{ name: 'Bien-être', items: [BATH] }] },
      'GET /shop/resources/5/slots': { open: true, days: [DAY] },
      'POST /orders/quote': (body) => { quotes.push(body); return { lines: [{ sessions: [{ date: DAY.date, start: '10:00', end: '11:00', label: 'mar 7 · 10:00' }] }], total: 38, totalLabel: '38 €' }; },
    }));
    renderApp('/boutique');
    fireEvent.click(await screen.findByRole('button', { name: /Bain nordique/ }));
    await waitFor(() => expect(document.querySelector('.bathplan')).not.toBeNull());
    expect(screen.getByText('Heures en plus')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.slot')).not.toBeNull());
    fireEvent.click(document.querySelector('.slot'));
    expect(await screen.findByText('8 € l’unité')).toBeInTheDocument();
    fireEvent.click(within(document.querySelector('.equipment-counts')).getByRole('button', { name: 'Plus' }));
    await waitFor(() => expect(quotes.some((q) => JSON.stringify(q).includes('"equipment":1'))).toBe(true));
  });
});
