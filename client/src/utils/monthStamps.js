import { calendarApi } from '../services/calendarApi';
import { monthGridRange } from './calendarLayout';

/**
 * The server's current stamp of each loaded calendar month, in one request (specs/planning/calendar-property-parity.md rule 37).
 * `months` are `{ year, month }` (month 0-based); the answer is keyed `${year}-${month}`, the key `useMonthDataCache` uses.
 */
export async function loadMonthStamps(months, { propertyId, signal } = {}) {
  const ranges = months.map(({ year, month }) => ({ key: `${year}-${month}`, ...monthGridRange(year, month) }));
  const { stamps } = await calendarApi.getCalendarStamps({ ranges, propertyId, signal });
  return Object.fromEntries(ranges.map(({ key, from, to }) => [key, stamps[`${from}:${to}`]]));
}
