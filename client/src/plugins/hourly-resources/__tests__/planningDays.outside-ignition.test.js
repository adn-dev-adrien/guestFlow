// specs/resources/resource-ignition-task.md rule 8 — an outside booking's ignition card is keyed by its booking, so two bookings never collide.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../sdk', () => ({
  api: {
    getPlanningResourceCards: vi.fn(async () => ({ resourceCardsByDate: { [EVE]: { items: [
      { kind: 'ignition', reservationId: null, bookingId: 6, resourceId: 2, start: '13:00', time: '07:00' },
      { kind: 'ignition', reservationId: null, bookingId: 7, resourceId: 2, start: '13:00', time: '07:00' },
    ] } } })),
    getResourceBookingPlanningEvents: vi.fn(async () => []),
  },
}));

import { loadResourceDays } from '../planningDays';

const EVE = '2026-11-14'; // date-literal-ok: the key of a card, nothing compares the day with today

describe('planningDays outside-booking ignitions', () => {
  it('gives each its own key', async () => {
    const days = await loadResourceDays({ from: EVE, to: EVE });
    const keys = days[EVE].map((e) => e.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('ign-b6-13:00');
  });
});
