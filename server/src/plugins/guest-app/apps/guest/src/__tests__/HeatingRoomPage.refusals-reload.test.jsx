// specs/guest-app/guest-app-heating-control.md rule 18 — a 403 or a refusal by the house reads /home again at once, so the
// page goes back to « Domotique » when the room is no longer pilotable (and shows the lock when it is merely locked).
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { HOME } from './smartHomeFixtures';
import { heatedHome, heatingOf, homeRoutes } from './heatingFixtures';

const reads = (calls) => calls.filter((c) => c.method === 'GET' && c.path === '/home');

describe('Chauffage — a refused order re-reads the page (rule 18)', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('a 403: /home is read again at once, and a room no longer pilotable sends the guest back', async () => {
    let gone = false;
    const { calls } = stubApi(homeRoutes({
      'GET /home': () => (gone ? HOME : heatedHome()),
      'POST /home/heating/r9': () => { gone = true; return { status: 403, error: { code: 'NOT_PILOTABLE', message: 'Ce chauffage ne se commande pas pour le moment.' } }; },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('switch', { name: 'Chauffage' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(reads(calls).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('switch', { name: 'Chauffage' })).toBeNull();
  });

  it('a 403 NOT_EDITABLE: the page is read again and shows the room locked', async () => {
    let locked = false;
    const { calls } = stubApi(homeRoutes({
      'GET /home': () => heatedHome(locked ? heatingOf({ editable: false, state: 'host', stateLabel: 'Réglé par l’hôte', statusLine: 'Réglé par l’hôte' }) : heatingOf()),
      'POST /home/heating/r9': () => { locked = true; return { status: 403, error: { code: 'NOT_EDITABLE', message: 'Le chauffage de cette pièce est verrouillé pour le moment.' } }; },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('switch', { name: 'Chauffage' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(reads(calls)).toHaveLength(2);
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeDisabled();
  });

  it('a refusal by the house: /home is read again at once, the room gone sends the guest back', async () => {
    let gone = false;
    const { calls } = stubApi(homeRoutes({
      'GET /home': () => (gone ? HOME : heatedHome()),
      'POST /home/heating/r9': { id: 8, state: 'pending', on: false },
      'GET /home/commands/8': () => { gone = true; return { id: 8, state: 'refused', on: false, reason: 'not_occupied', message: 'Possible uniquement pendant le séjour.' }; },
    }));
    renderApp('/domotique/r9');
    fireEvent.click(await screen.findByRole('switch', { name: 'Chauffage' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(reads(calls).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('switch', { name: 'Chauffage' })).toBeNull();
  });
});
