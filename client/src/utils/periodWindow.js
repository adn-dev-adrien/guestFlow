/**
 * The custom window rules of PeriodSelector (specs/accounting/finance-dashboard-redesign.md rules 1-2, rule 51): pure, so
 * the plugin SDK can export `customWindowError` without loading the component at boot.
 */
import { HORIZON_MESSAGE, PAST_HORIZON_MESSAGE } from '../constants/dateHorizon';
import { dateWindowMessage } from './dateHorizon';
import { isRealIsoDay, localIsoToday } from './isoDay';

export const MAX_CUSTOM_WINDOW_DAYS = 750;
export const PERIOD_MESSAGES = {
  missingDates: 'Deux dates à choisir.',
  reversed: 'La date de début doit précéder la date de fin.',
  tooWide: `Période trop longue : ${MAX_CUSTOM_WINDOW_DAYS} jours au plus.`,
  tooFar: HORIZON_MESSAGE,
  tooOld: PAST_HORIZON_MESSAGE,
};

const DAY_MS = 86400000;

export function customWindowError(from, to, today = localIsoToday()) {
  if (!isRealIsoDay(from) || !isRealIsoDay(to)) return PERIOD_MESSAGES.missingDates;
  if (from > to) return PERIOD_MESSAGES.reversed;
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS > MAX_CUSTOM_WINDOW_DAYS) return PERIOD_MESSAGES.tooWide;
  return dateWindowMessage(from, today) || dateWindowMessage(to, today);
}
