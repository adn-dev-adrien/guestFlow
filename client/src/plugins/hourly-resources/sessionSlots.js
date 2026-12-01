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

/** The 5-minute choices from opening to closing. */
export function timeChoices(openTime, closeTime) {
  const out = [];
  for (let m = timeToMinutes(openTime); m <= timeToMinutes(closeTime); m += BOOKING_STEP_MINUTES) out.push(minutesToTime(m));
  return out;
}

/** Every half-hour tile of the day, opening to closing: `{ key: 'HH:MM', hour: '9h', minute: '30' }`. */
export function dayTiles(openTime, closeTime) {
  const out = [];
  for (let m = timeToMinutes(openTime); m + TILE_MINUTES <= timeToMinutes(closeTime); m += TILE_MINUTES) {
    const key = minutesToTime(m);
    out.push({ key, hour: `${Math.floor(m / 60)}h`, minute: key.slice(3) });
  }
  return out;
}
