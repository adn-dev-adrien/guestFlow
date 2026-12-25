// The time grid of a session fiche (specs/resources/outside-booking-fiche-page.md rules 12, 24): the 5-minute choices of the start and end fields, the
// half-hour tiles of the strip, and the overlap judgement of the occupied slots the server answers. UX only — the server refuses what it must (rule 12).
export const BOOKING_STEP_MINUTES = 5;
export const TILE_MINUTES = 30;

export function timeToMinutes(time) {
  const [h, m] = (time || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
}

export function minutesToTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

/** Whether `[slotStart, slotEnd)` overlaps none of the occupied slots, their reset (`turnover`) included. */
export function isSlotAvailable(slotStart, slotEnd, occupiedSlots) {
  return !occupiedSlots.some((occupied) => {
    const occupiedStart = timeToMinutes(occupied.startTime);
    const occupiedEnd = timeToMinutes(occupied.endTime) + (occupied.turnover || 0);
    const newStart = timeToMinutes(slotStart);
    const newEnd = timeToMinutes(slotEnd);
    return newStart < occupiedEnd && newEnd + (occupied.turnover || 0) > occupiedStart;
  });
}

/** Whether the half-hour tile at `slotStart` overlaps an occupied slot's own hours (as opposed to only its reset): the « déjà réservé » tiles. */
export function isTileBooked(slotStart, occupiedSlots) {
  const start = timeToMinutes(slotStart);
  return occupiedSlots.some((o) => start < timeToMinutes(o.endTime) && start + TILE_MINUTES > timeToMinutes(o.startTime));
}

/**
 * The strip's tiles for a session (specs/resources/outside-booking-fiche-page.md rule 24): in the session, its end hour
 * included, booked (hatched), refused only by another booking's turnover, or the session's own turnover (still clickable).
 * `pickingEnd`: the next click is the end hour, so a tile is refused only when the session cannot end there.
 */
export function sessionTiles({ tiles, startTime, endTime, occupiedSlots, turnoverMinutes, closeTime = '24:00', pickingEnd = false }) {
  const startMinutes = startTime ? timeToMinutes(startTime) : null;
  const endMinutes = endTime ? timeToMinutes(endTime) : null;
  return tiles.map((tile) => {
    const m = timeToMinutes(tile.key);
    const inRange = startMinutes != null && endMinutes != null && m >= startMinutes && m <= endMinutes;
    const refused = !inRange && !isSlotAvailable(tile.key, minutesToTime(m + TILE_MINUTES), occupiedSlots);
    const canEndHere = pickingEnd && startMinutes != null && m > startMinutes && isSlotAvailable(startTime, tile.key, occupiedSlots);
    const booked = refused && isTileBooked(tile.key, occupiedSlots);
    const busy = booked && !canEndHere;
    const turnover = refused && !booked;
    // A tile past the end stands for the half-hour that leads to it: a session ending at 18:00 with a 30-minute reset marks 18:30.
    const ownTurnover = !inRange && !refused && turnoverMinutes > 0 && endMinutes != null && m > endMinutes && m < endMinutes + turnoverMinutes + TILE_MINUTES;
    return {
      ...tile,
      inRange,
      isStart: startMinutes != null && m === startMinutes,
      isEnd: inRange && m === endMinutes,
      busy,
      busyLabel: busy ? 'déjà réservé' : undefined,
      turnover: turnover || ownTurnover,
      turnoverLabel: turnover ? 'remise en état' : (ownTurnover ? 'remise en état de la séance' : undefined),
      turnoverRefused: turnover && !canEndHere,
      disabled: m + TILE_MINUTES > timeToMinutes(closeTime) && !canEndHere, // too close to closing to start a session, only to end one
    };
  });
}

/** The 5-minute choices from opening to closing. */
export function timeChoices(openTime, closeTime) {
  const out = [];
  for (let m = timeToMinutes(openTime); m <= timeToMinutes(closeTime); m += BOOKING_STEP_MINUTES) out.push(minutesToTime(m));
  return out;
}

/** Every half-hour tile of the day, opening to closing included (a session may end there): `{ key: 'HH:MM', hour: '9h', minute: '30' }`. */
export function dayTiles(openTime, closeTime) {
  const out = [];
  for (let m = timeToMinutes(openTime); m <= timeToMinutes(closeTime); m += TILE_MINUTES) {
    const key = minutesToTime(m);
    out.push({ key, hour: `${Math.floor(m / 60)}h`, minute: key.slice(3) });
  }
  return out;
}

/**
 * Where the strip's window begins (index of its first tile) so that the session shows: its start tile one tile from the left, like the stay strip opens on the arrival, and its end
 * inside the window whenever the session fits it. No session yet: the opening tile.
 */
export function stripWindowStart({ tiles, visible, startTime, endTime }) {
  if (!startTime) return 0;
  const startIndex = tiles.findIndex((tile) => tile.key === startTime);
  if (startIndex < 0) return 0;
  const lastIndex = endTime ? tiles.findIndex((tile) => tile.key === endTime) : startIndex;
  let first = Math.max(0, startIndex - 1);
  if (lastIndex >= first + visible && lastIndex - (visible - 1) <= startIndex) first = lastIndex - (visible - 1);
  return Math.max(0, Math.min(first, Math.max(0, tiles.length - visible)));
}
