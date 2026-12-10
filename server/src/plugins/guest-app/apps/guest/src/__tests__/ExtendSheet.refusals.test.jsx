// specs/guest-app/guest-app-bath-session-access.md rule 19 and rule 27 (loop December 2 round 2, guest-app-bath-demo-c1, -c2) — « Prolonger d'une heure » adapts to the server's refusals:
// it sends the end the quote showed; a changed session (EXTENSION_STALE) shows the new proposal; a refused card leaves « Régler sur place »; the idempotency key follows the cart's pattern.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ExtendSheet from '../components/ExtendSheet';
import { OFFLINE, stubApi } from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const QUOTE = {
  lines: [], total: 45, totalLabel: '45 €', endTime: '21:00', untilLabel: '21 h', canPayCard: true, noteLabel: 'Régler sur place',
};
const open = () => render(<MemoryRouter><ExtendSheet open onClose={() => {}} onDone={() => {}} /></MemoryRouter>);
const keyOf = (fetchStub, i) => fetchStub.mock.calls.filter(([url]) => String(url).endsWith('/session/extend'))[i][1].headers['Idempotency-Key'];

describe('ExtendSheet — refusals', () => {
  it('rule 19: the ask carries the end the quote showed', async () => {
    const { calls } = stubApi({ 'POST /session/extend/quote': QUOTE, 'POST /session/extend': { orderId: 4, status: 'confirmed' }, 'GET /orders/4': { id: 4 } });
    open();
    await userEvent.click(await screen.findByRole('radio', { name: /Régler sur place/ }));
    await userEvent.click(screen.getByRole('button', { name: /Régler sur place · 45 €/ }));
    await vi.waitFor(() => expect(calls.find((c) => c.path === '/session/extend').body).toEqual({ payment: 'note', endTime: '21:00' }));
  });

  it('rule 19: a stale ask is refused, the sheet says so and shows the new proposal', async () => {
    let quotes = 0;
    const { calls } = stubApi({
      'POST /session/extend/quote': () => { quotes += 1; return quotes === 1 ? QUOTE : { ...QUOTE, endTime: '22:00', untilLabel: '22 h' }; },
      'POST /session/extend': { status: 409, error: { code: 'EXTENSION_STALE', message: 'La séance a changé : voici la nouvelle proposition.' } },
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Payer 45 €/ }));
    expect(await screen.findByText('La séance a changé : voici la nouvelle proposition.')).toBeInTheDocument();
    expect(await screen.findByText(/jusqu’à 22 h/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/session/extend/quote')).toHaveLength(2);
  });

  it('rule 26: the re-quote after a stale ask keeps the way to pay the guest chose', async () => {
    let quotes = 0;
    stubApi({
      'POST /session/extend/quote': () => { quotes += 1; return quotes === 1 ? QUOTE : { ...QUOTE, endTime: '22:00', untilLabel: '22 h', totalLabel: '50 €' }; },
      'POST /session/extend': { status: 409, error: { code: 'EXTENSION_STALE', message: 'La séance a changé : voici la nouvelle proposition.' } },
    });
    open();
    await userEvent.click(await screen.findByRole('radio', { name: /Régler sur place/ }));
    await userEvent.click(screen.getByRole('button', { name: /Régler sur place · 45 €/ }));
    expect(await screen.findByText(/jusqu’à 22 h/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Régler sur place/ })).toBeChecked();
    expect(screen.getByRole('button', { name: /Régler sur place · 50 €/ })).toBeEnabled();
  });

  it('rule 25: CARD_UNAVAILABLE switches the sheet to « Régler sur place »', async () => {
    stubApi({
      'POST /session/extend/quote': QUOTE,
      'POST /session/extend': { status: 409, error: { code: 'CARD_UNAVAILABLE', message: 'Le paiement par carte est indisponible : choisissez « Régler sur place ».' } },
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Payer 45 €/ }));
    expect(await screen.findByRole('button', { name: /Régler sur place · 45 €/ })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: /carte/i })).toBeNull();
  });

  it('rule 19: a refused ask drops its key; a lost answer keeps it; another payment is a new key', async () => {
    let answer = { status: 409, error: { code: 'EXTEND_FAILED', message: 'La séance ne peut pas être prolongée.' } };
    const { fetchStub } = stubApi({ 'POST /session/extend/quote': QUOTE, 'POST /session/extend': () => answer });
    open();
    const pay = await screen.findByRole('button', { name: /Payer 45 €/ });
    await userEvent.click(pay);
    await screen.findByText('La séance ne peut pas être prolongée.');
    await userEvent.click(screen.getByRole('button', { name: /Payer 45 €/ }));
    await vi.waitFor(() => expect(fetchStub.mock.calls.filter(([url]) => String(url).endsWith('/session/extend'))).toHaveLength(2));
    expect(keyOf(fetchStub, 1)).not.toBe(keyOf(fetchStub, 0));
    answer = OFFLINE;
    await userEvent.click(screen.getByRole('button', { name: /Payer 45 €/ }));
    await userEvent.click(screen.getByRole('button', { name: /Payer 45 €/ }));
    await vi.waitFor(() => expect(fetchStub.mock.calls.filter(([url]) => String(url).endsWith('/session/extend'))).toHaveLength(4));
    expect(keyOf(fetchStub, 3)).toBe(keyOf(fetchStub, 2));
    await userEvent.click(screen.getByRole('radio', { name: /Régler sur place/ }));
    await userEvent.click(screen.getByRole('button', { name: /Régler sur place · 45 €/ }));
    await vi.waitFor(() => expect(fetchStub.mock.calls.filter(([url]) => String(url).endsWith('/session/extend'))).toHaveLength(5));
    expect(keyOf(fetchStub, 4)).not.toBe(keyOf(fetchStub, 3));
  });
});
