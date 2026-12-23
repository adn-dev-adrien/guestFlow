// specs/resources/outside-booking-fiche-page.md rule 24 — which refused tiles are booked hours and which are only a turnover.
import { describe, expect, it } from 'vitest';
import { dayTiles, isSlotAvailable, isTileBooked, sessionTiles } from '../sessionSlots';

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

describe('sessionTiles', () => {
  const tiles = sessionTiles({
    tiles: dayTiles('16:30', '21:00'), startTime: '17:00', endTime: '18:00', occupiedSlots: OCCUPIED, turnoverMinutes: 30,
  });
  const at = (key) => tiles.find((t) => t.key === key);

  it('draws the session, its own reset (clickable), the other booking and its reset (refused)', () => {
    expect(at('17:00')).toMatchObject({ inRange: true, isStart: true, turnover: false });
    expect(at('17:30')).toMatchObject({ inRange: true, isEnd: true });
    expect(at('18:00')).toMatchObject({ turnover: true, turnoverRefused: false, turnoverLabel: 'remise en état de la séance' });
    expect(at('18:30')).toMatchObject({ turnover: true, turnoverRefused: true, turnoverLabel: 'remise en état' });
    expect(at('19:00')).toMatchObject({ busy: true, turnover: false });
    expect(at('20:00')).toMatchObject({ turnover: true, turnoverRefused: true });
    expect(at('20:30')).toMatchObject({ busy: false, turnover: false });
  });

  it('no own reset without an end or with a zero turnover', () => {
    expect(sessionTiles({ tiles: dayTiles('17:00', '19:00'), startTime: '17:00', endTime: '', occupiedSlots: [], turnoverMinutes: 30 }).some((t) => t.turnover)).toBe(false);
    expect(sessionTiles({ tiles: dayTiles('17:00', '19:00'), startTime: '17:00', endTime: '18:00', occupiedSlots: [], turnoverMinutes: 0 }).some((t) => t.turnover)).toBe(false);
  });
});
