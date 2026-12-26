// specs/guest-app/guest-app-bath-home-scheduling.md rule 25 (loop December 3, guest-shop-6) — a session already in the cart comes back on the bath page:
// a block longer than a slot as the « À la suite » block, « Retirer » on it keeps the hours; and the pay button's sticky offset cancels the scroll padding.
import { readFileSync } from 'node:fs';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SHOP_BATH, SLOTS, quoteOf } from './bathPlanFixtures';

const BLOCK = { date: '2099-07-07', start: '19:00', end: '22:00' };

describe('bath page — the cart comes back', () => {
  it('a 3 h block booked « À la suite » comes back as that block, not as spread picks', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:1:2099-07-06T16:00:00+02:00': { lines: [{ kind: 'resource', id: 5, quantity: 1, sessions: [BLOCK] }], meta: {} } }));
    stubApi(baseRoutes({
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'GET /shop/resources/5/blocks': { open: true, hours: 3, anyStart: true, days: [{ date: '2099-07-07', label: 'mar. 7 juil.', starts: [{ start: '19:00', end: '22:00', eveningMinutes: 180 }] }] },
      'POST /orders/quote': quoteOf(90, [{ key: 'evening', label: 'Soirée', amount: 90, amountLabel: '90 €' }]),
    }));
    renderApp('/bain/programmer/5');
    expect(await screen.findByRole('button', { name: 'À la suite' })).toHaveAttribute('aria-pressed', 'true');
    expect((await screen.findByText('19 h – 22 h')).closest('button')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Séances choisies')).toBeNull();
  });

  // Rule 25 — « Retirer » on a session the quote refuses: the block keeps the hours (« À la suite »), a pick gives its hour back (« Réparties »).
  const taken = (from) => (body) => {
    const q = quoteOf(90, [{ key: 'evening', label: 'Soirée', amount: 90, amountLabel: '90 €' }])(body);
    q.lines[0].sessions = body.lines[0].sessions.map((s) => (s.start === from ? { ...s, label: 'mar. 7 juil.', unavailable: true, reasonLabel: 'Ce créneau vient d’être pris' } : s));
    return q;
  };
  const stubCart = (sessions, from) => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:1:2099-07-06T16:00:00+02:00': { lines: [{ kind: 'resource', id: 5, quantity: 1, sessions }], meta: {} } }));
    stubApi(baseRoutes({
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'GET /shop/resources/5/blocks': { open: true, hours: 3, anyStart: true, days: [{ date: '2099-07-07', label: 'mar. 7 juil.', starts: [{ start: '19:00', end: '22:00', eveningMinutes: 180 }] }] },
      'POST /orders/quote': taken(from),
    }));
    renderApp('/bain/programmer/5');
  };

  it('« Retirer » on the refused « À la suite » block unselects it and keeps the extra hours', async () => {
    stubCart([BLOCK], '19:00');
    const retirer = await screen.findByRole('button', { name: 'Retirer' });
    expect(screen.getByRole('group', { name: 'Heures en plus' })).toHaveTextContent('3');
    fireEvent.click(retirer);
    await waitFor(() => expect(screen.getByText('19 h – 22 h').closest('button')).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.getByRole('group', { name: 'Heures en plus' })).toHaveTextContent('3');
  });

  it('« Retirer » on a refused pick drops it and takes one extra hour off', async () => {
    stubCart([{ date: '2099-07-07', start: '16:00', end: '17:00' }, { date: '2099-07-07', start: '17:00', end: '18:00' }], '17:00');
    const retirer = await screen.findByRole('button', { name: 'Retirer' });
    expect(screen.getByRole('group', { name: 'Heures en plus' })).toHaveTextContent('2');
    fireEvent.click(retirer);
    await waitFor(() => expect(screen.getByRole('group', { name: 'Heures en plus' })).toHaveTextContent('1'));
    expect(screen.getByText('17 h – 18 h').closest('button')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('16 h – 17 h').closest('button')).toHaveAttribute('aria-pressed', 'true');
  });

  it('the pay button offsets the padding of its scroller (sticky is measured inside it)', () => {
    const css = readFileSync(`${process.cwd()}/src/styles.css`, 'utf8');
    expect(css).toMatch(/\.cart-pay\{[^}]*bottom:calc\(58px \+ var\(--sab\) - var\(--padb/);
    expect(css).toMatch(/\.scroll\{--padb:calc\(150px \+ var\(--sab\)\);[^}]*padding-bottom:var\(--padb\)/);
  });
});
