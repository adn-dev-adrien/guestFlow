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
    expect(at('17:30')).toMatchObject({ inRange: true, isEnd: false });
    expect(at('18:00')).toMatchObject({ inRange: true, isEnd: true, turnover: false });
    expect(at('18:30')).toMatchObject({ turnover: true, turnoverRefused: true, turnoverLabel: 'remise en état' });
    expect(at('19:00')).toMatchObject({ busy: true, turnover: false });
    expect(at('20:00')).toMatchObject({ turnover: true, turnoverRefused: true });
    expect(at('20:30')).toMatchObject({ busy: false, turnover: false });
  });

  it('the end hour is in the session and the next tile is its reset, whether it lasts 15 or 30 minutes', () => {
    for (const turnoverMinutes of [15, 30]) {
      const day = sessionTiles({
        tiles: dayTiles('17:00', '22:00'), startTime: '17:00', endTime: '18:00', occupiedSlots: [], turnoverMinutes, closeTime: '22:00',
      });
      expect(day.filter((t) => t.inRange).map((t) => t.key)).toEqual(['17:00', '17:30', '18:00']);
      expect(day.filter((t) => t.turnover).map((t) => [t.key, t.turnoverRefused])).toEqual([['18:30', false]]);
    }
  });

  it('while the end is picked, a tile the session can end on is clickable; the closing hour is only ever an end', () => {
    const day = (pickingEnd) => sessionTiles({
      tiles: dayTiles('17:00', '22:00'), startTime: '17:00', endTime: '17:30', occupiedSlots: [{ startTime: '19:00', endTime: '20:00', turnover: 30 }], turnoverMinutes: 30, closeTime: '22:00', pickingEnd,
    }).find((t) => t.key === '18:30');
    expect(day(false).turnoverRefused).toBe(true);
    expect(day(true).turnoverRefused).toBe(false);
    const closing = (pickingEnd) => sessionTiles({
      tiles: dayTiles('17:00', '22:00'), startTime: '21:00', endTime: '21:30', occupiedSlots: [], turnoverMinutes: 30, closeTime: '22:00', pickingEnd,
    }).at(-1);
    expect(closing(false)).toMatchObject({ key: '22:00', disabled: true });
    expect(closing(true)).toMatchObject({ key: '22:00', disabled: false });
  });

  it('an off-grid closing: the last tile starts no session that would end after it', () => {
    const last = sessionTiles({ tiles: dayTiles('16:00', '20:15'), startTime: '', endTime: '', occupiedSlots: [], turnoverMinutes: 30, closeTime: '20:15' }).at(-1);
    expect(last).toMatchObject({ key: '20:00', disabled: true });
  });

  it('a booking right behind: the end hour stays in the session and can be picked', () => {
    const at18 = (endTime, startTimeOfNext, turnover, pickingEnd) => sessionTiles({
      tiles: dayTiles('17:00', '22:00'), startTime: '17:00', endTime, occupiedSlots: [{ startTime: startTimeOfNext, endTime: '20:00', turnover }], turnoverMinutes: turnover, closeTime: '22:00', pickingEnd,
    }).find((t) => t.key === '18:00');
    expect(at18('18:00', '18:15', 15, false)).toMatchObject({ inRange: true, busy: false });
    expect(at18('17:30', '18:00', 0, true)).toMatchObject({ busy: false, disabled: false });
    expect(at18('17:30', '18:00', 0, false).busy).toBe(true);
  });

  it('no own reset without an end or with a zero turnover', () => {
    expect(sessionTiles({ tiles: dayTiles('17:00', '19:00'), startTime: '17:00', endTime: '', occupiedSlots: [], turnoverMinutes: 30 }).some((t) => t.turnover)).toBe(false);
    expect(sessionTiles({ tiles: dayTiles('17:00', '19:00'), startTime: '17:00', endTime: '18:00', occupiedSlots: [], turnoverMinutes: 0 }).some((t) => t.turnover)).toBe(false);
  });
});
