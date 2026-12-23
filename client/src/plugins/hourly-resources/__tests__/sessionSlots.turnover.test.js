// specs/resources/outside-booking-fiche-page.md rule 24 — which refused tiles are booked hours and which are only a turnover.
import { describe, expect, it } from 'vitest';
import { isSlotAvailable, isTileBooked } from '../sessionSlots';

const OCCUPIED = [{ startTime: '19:00', endTime: '20:00', turnover: 30 }];
const kind = (start, end) => (isTileBooked(start, OCCUPIED) ? 'booked' : (isSlotAvailable(start, end, OCCUPIED) ? 'free' : 'turnover'));

describe('isTileBooked', () => {
  it('splits booked hours from turnover tiles around a 19:00-20:00 booking with 30 min reset', () => {
    expect(kind('18:00', '18:30')).toBe('free');
    expect(kind('18:30', '19:00')).toBe('turnover');
    expect(kind('19:00', '19:30')).toBe('booked');
    expect(kind('19:30', '20:00')).toBe('booked');
    expect(kind('20:00', '20:30')).toBe('turnover');
    expect(kind('20:30', '21:00')).toBe('free');
  });
});
