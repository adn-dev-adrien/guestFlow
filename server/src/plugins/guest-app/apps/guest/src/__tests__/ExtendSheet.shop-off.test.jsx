// specs/guest-app/guest-app-bath-session-access.md rule 19 (loop December R1, guest-app-bath-demo-1, -3) — « Prolonger d'une heure » reads its ways to pay and its end hour from the quote, never from `/shop`:
// with the shop module off (`/shop` answers 404) the price and the confirm button still show.
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ExtendSheet from '../components/ExtendSheet';
import { stubApi } from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const QUOTE = {
  lines: [], total: 45, totalLabel: '45 €', endTime: '22:00', untilLabel: '22 h', canPayCard: false, noteLabel: 'Régler sur place',
};

describe('ExtendSheet — shop module off', () => {
  it('rule 19: the quote alone is enough, /shop is never asked', async () => {
    const { calls } = stubApi({
      'POST /session/extend/quote': QUOTE,
      'GET /shop': { status: 404, error: { code: 'MODULE_OFF', message: 'Ce service n’est pas proposé dans ce logement.' } },
    });
    render(<MemoryRouter><ExtendSheet open onClose={() => {}} onDone={() => {}} /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Régler sur place · 45 €' })).toBeEnabled();
    expect(screen.getByText(/jusqu’à 22 h/)).toBeInTheDocument();
    expect(screen.queryByText(/n’est pas proposé/)).toBeNull();
    expect(calls.some((c) => c.path === '/shop')).toBe(false);
  });

  it('rule 19: the card is the first choice when the quote says it works', async () => {
    stubApi({ 'POST /session/extend/quote': { ...QUOTE, canPayCard: true } });
    render(<MemoryRouter><ExtendSheet open onClose={() => {}} onDone={() => {}} /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Payer 45 €' })).toBeEnabled();
  });
});
