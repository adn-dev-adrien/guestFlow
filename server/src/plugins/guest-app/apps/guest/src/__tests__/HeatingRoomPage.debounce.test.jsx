// specs/guest-app/guest-app-heating-control.md rules 6, 9 — the orders: a burst of presses is one order sent 1 s after the
// last, followed until the house answers; the switch moves on the press; a refusal brings the previous state back with the reason.
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { heatedHome, heatingOf, homeRoutes } from './heatingFixtures';

const orders = (calls) => calls.filter((c) => c.method === 'POST');

describe('Chauffage — the orders (rules 6, 9)', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('three presses are one order, 1 s after the last; « Envoi… » then the confirmation with the house’s value', async () => {
    let confirmed = false;
    const { calls } = stubApi(homeRoutes({
      'GET /home': () => heatedHome(confirmed ? heatingOf({ setpoint: '21,5', setpointValue: 21.5 }) : heatingOf()),
      'POST /home/heating/r9': { id: 5, state: 'pending', on: true },
      'GET /home/commands/5': () => { confirmed = true; return { id: 5, state: 'done', on: true }; },
    }));
    renderApp('/domotique/r9');
    const plus = await screen.findByRole('button', { name: 'Monter la consigne' });
    fireEvent.click(plus); fireEvent.click(plus); fireEvent.click(plus);
    expect(screen.getByRole('button', { name: /Consigne, toucher pour saisir : 21,5/ })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(orders(calls)).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(orders(calls)).toHaveLength(1);
    expect(orders(calls)[0].body).toEqual({ setpoint: 21.5 });
    expect(screen.getByText('Envoi…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(await screen.findByText('Consigne réglée à 21,5 °C')).toBeInTheDocument();
  });

  it('refused by the house: the previous value comes back with the reason', async () => {
    stubApi(homeRoutes({
      'GET /home': heatedHome(),
      'POST /home/heating/r9': { id: 6, state: 'pending', on: true },
      'GET /home/commands/6': { id: 6, state: 'expired', on: true, message: 'La maison ne répond pas. Réessayer dans un instant.' },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('button', { name: 'Monter la consigne' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(await screen.findByText('La maison ne répond pas. Réessayer dans un instant.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Consigne, toucher pour saisir : 20,0/ })).toBeInTheDocument();
  });

  it('the switch moves on the press (« Extinction… »), sends { on: false }, and the house’s state comes back', async () => {
    let confirmed = false;
    const frost = heatingOf({ on: false, state: 'frost', stateLabel: 'Hors gel', statusLine: 'Hors gel' });
    const { calls } = stubApi(homeRoutes({
      'GET /home': () => heatedHome(confirmed ? frost : heatingOf()),
      'POST /home/heating/r9': { id: 7, state: 'pending', on: false },
      'GET /home/commands/7': () => { confirmed = true; return { id: 7, state: 'done', on: false }; },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('switch', { name: 'Chauffage' }));
    expect(await screen.findByText('Extinction…')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toHaveAttribute('aria-checked', 'false');
    expect(orders(calls)[0].body).toEqual({ on: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(await screen.findByText('Hors gel')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Consigne' })).toBeNull();
  });

  it('a refused switch goes back to its state and says why', async () => {
    stubApi(homeRoutes({
      'GET /home': heatedHome(),
      'POST /home/heating/r9': { status: 403, error: { code: 'NOT_PILOTABLE', message: 'Ce chauffage ne se commande pas pour le moment.' } },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('switch', { name: 'Chauffage' }));
    expect(await screen.findByText('Ce chauffage ne se commande pas pour le moment.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toHaveAttribute('aria-checked', 'true');
  });
});
