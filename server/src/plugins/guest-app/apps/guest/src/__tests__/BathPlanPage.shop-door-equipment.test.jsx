// specs/resources/per-person-equipment.md rule 21 — the guest picks bath slots and sets a count of the resource's equipment per session: the count rides on the session sent
// to the server's quote (the button total is the server's), and the app computes nothing.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  SHOP, baseRoutes, item, renderApp, stubApi,
} from './guestFixtures';

const BATH = item({
  kind: 'resource', id: 5, title: 'Bain nordique', scheduling: 'hourly', priceLabel: '30 €', equipment: { label: 'Peignoirs', max: 4, unitLabel: '8 €' },
});
const DAY = { date: '2026-12-01', label: 'mar 1', available: true, openingBands: [{ open: true, from: '10:00', to: '19:00' }], slots: [{ start: '10:00', end: '11:00', state: 'free', band: 'day', priceLabel: '30 €' }] }; // date-literal-ok: a fixture day the stubbed server answers

describe('bath picker — equipment per session (rule 21)', () => {
  it('shows a count per picked session with the unit price, and sends the count in the quote', async () => {
    const quotes = [];
    stubApi(baseRoutes({
      'GET /shop': { ...SHOP, categories: [{ name: 'Bien-être', items: [BATH] }] },
      'GET /shop/resources/5/slots': { open: true, days: [DAY] },
      'POST /orders/quote': (body) => { quotes.push(body); return { lines: [{ sessions: [{ date: DAY.date, start: '10:00', end: '11:00', label: 'mar 1 · 10:00' }] }], totalLabel: '38 €' }; },
    }));
    renderApp('/boutique/bain/5');
    expect(screen.queryByText(/l’unité/)).toBeNull();
    await waitFor(() => expect(document.querySelector('.slot')).not.toBeNull());
    fireEvent.click(document.querySelector('.slot'));
    expect(await screen.findByText('8 € l’unité')).toBeInTheDocument();
    fireEvent.click(within(document.querySelector('.equipment-counts')).getByRole('button', { name: 'Plus' }));
    await waitFor(() => expect(quotes.some((q) => JSON.stringify(q).includes('"equipment":1'))).toBe(true));
  });
});
