// specs/guest-app/guest-app-arrival-signal.md rules 3-4, 6 — the arrival card on the arrival day: « Vous êtes arrivé ? », « Signaler mon arrivée » first and « Changer l’heure » second, then the sent line with nothing more to tap.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { CARD_SAID, arrivalRoutes, meWithArrival } from './arrivalTimeFixtures';
import { SIGNAL_OPEN, SIGNAL_SENT, signalRoutes } from './arrivalSignalFixtures';

afterEach(() => vi.unstubAllGlobals());

describe('arrival card — « Signaler mon arrivée »', () => {
  it('rules 3-4: the server’s question and planned hour, the signal first and the hour second', async () => {
    stubApi(signalRoutes().routes);
    renderApp('/');
    expect(await screen.findByText('Vous êtes arrivé ?')).toBeInTheDocument();
    expect(screen.getByText('Arrivée prévue à 16 h')).toBeInTheDocument();
    const buttons = screen.getByText('Vous êtes arrivé ?').closest('section').querySelectorAll('button');
    expect([...buttons].map((b) => b.textContent)).toEqual(['Signaler mon arrivée', 'Changer l’heure']);
    expect(screen.queryByText('Indiquer l’heure')).toBeNull();
  });

  it('rule 4: « Changer l’heure » still opens the hour sheet', async () => {
    const { calls } = stubApi(signalRoutes().routes);
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Changer l’heure' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'GET' && c.path === '/arrival-time')).toBe(true));
  });

  it('rule 6: once sent the card says so with the server’s hour and offers no button', async () => {
    stubApi(signalRoutes({ signal: SIGNAL_SENT }).routes);
    renderApp('/');
    expect(await screen.findByText('L’équipe est prévenue · 16 h 42')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Signaler mon arrivée' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Changer l’heure' })).toBeNull();
  });

  it('rule 3: no arrivalSignal in /me, no change to the card', async () => {
    stubApi(arrivalRoutes({ 'GET /me': meWithArrival(CARD_SAID) }));
    renderApp('/');
    expect(await screen.findByText('Arrivée à 18 h · départ à 11 h')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Signaler mon arrivée' })).toBeNull();
    expect(screen.queryByText('Vous êtes arrivé ?')).toBeNull();
  });

  it('rule 3: a payment awaited keeps « Reprendre le paiement » beside the signal', async () => {
    const pending = { ...CARD_SAID, state: 'pending', title: 'Arrivée à 14 h en attente de paiement', action: { key: 'resume', label: 'Reprendre le paiement' } };
    stubApi(signalRoutes({ signal: SIGNAL_OPEN, over: { 'GET /me': () => meWithArrival(pending, { arrivalSignal: SIGNAL_OPEN }) } }).routes);
    renderApp('/');
    expect(await screen.findByRole('button', { name: 'Reprendre le paiement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Signaler mon arrivée' })).toBeInTheDocument();
  });
});
