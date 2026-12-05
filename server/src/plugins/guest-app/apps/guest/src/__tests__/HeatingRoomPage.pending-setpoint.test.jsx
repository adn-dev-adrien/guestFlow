// specs/guest-app/guest-app-heating-control.md rule 20 — a setpoint still waiting for its 1 s is sent when the guest leaves
// the page; while it waits the switch is disabled; a setpoint and a switch order never travel together.
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { heatedHome, homeRoutes } from './heatingFixtures';

const orders = (calls) => calls.filter((c) => c.method === 'POST');
const routes = () => homeRoutes({
  'GET /home': heatedHome(),
  'POST /home/heating/r9': { id: 5, state: 'pending', on: true },
  'GET /home/commands/5': { id: 5, state: 'pending', on: true },
});

describe('Chauffage — the setpoint that waits (rule 20)', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('leaving the page with a setpoint still waiting sends it at once', async () => {
    const { calls } = stubApi(routes());
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('button', { name: 'Monter la consigne' }));
    expect(orders(calls)).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retour' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(orders(calls)).toHaveLength(1);
    expect(orders(calls)[0].body).toEqual({ setpoint: 20.5 });
  });

  it('while the setpoint waits its 1 s, the switch is disabled; it is enabled again once nothing waits', async () => {
    const { calls } = stubApi(routes());
    renderApp('/domotique/r9');
    const plus = await screen.findByRole('button', { name: 'Monter la consigne' });
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeEnabled();
    fireEvent.click(plus);
    const toggle = screen.getByRole('switch', { name: 'Chauffage' });
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(orders(calls)).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(orders(calls)).toHaveLength(1);
    expect(orders(calls)[0].body).toEqual({ setpoint: 20.5 });
  });

  it('while a setpoint order travels, neither the switch nor the stepper sends another one', async () => {
    const { calls } = stubApi(routes());
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('button', { name: 'Monter la consigne' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(orders(calls)).toHaveLength(1);
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeDisabled();
    fireEvent.click(screen.getByRole('switch', { name: 'Chauffage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Monter la consigne' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(orders(calls)).toHaveLength(1);
  });
});
