/**
 * useDepartureFromMinNights — the departure the fiche proposes when the arrival is set or changed
 * (specs/reservations/multi-property-stays.md rules 24-26).
 *
 * The departure becomes arrival + the minimum nights of the arrival's season when it is EMPTY or SHORTER than that minimum; a longer stay already
 * entered is kept. The minimum is the server's (`GET /api/properties/min-nights`, the strictest of the stay's properties); this hook only asks and
 * writes the date. Only the latest request counts, and its answer is dropped when the arrival moved meanwhile.
 *
 *   form          the fiche's form (`startDate`, `endDate`)
 *   setDeparture  (endDate) => void — writes the departure
 *   propertyIds   the properties whose minimum counts (the fiche's property; the chosen ones in multi; every property in a privatization)
 *
 * Returns `{ note, proposeDeparture(arrival), clearNote() }`. `note` = `{ minNights, propertyName, seasonLabel }` while the departure on screen is the
 * one this hook set, otherwise null.
 */
import { useCallback, useRef, useState } from 'react';
import { catalogueApi } from '../services/catalogueApi';
import { daysBetween } from '../utils/calendarLayout';
import { shiftDate } from '../utils/calendarVisuals';

export default function useDepartureFromMinNights({ form, setDeparture, propertyIds }) {
  const [note, setNote] = useState(null);
  const seqRef = useRef(0);
  const latest = useRef({});
  latest.current = { form, setDeparture, propertyIds };

  const proposeDeparture = useCallback(async (arrival) => {
    const ids = (latest.current.propertyIds || []).filter(Boolean);
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    if (!arrival || ids.length === 0) { setNote(null); return; }
    try {
      const answer = await catalogueApi.getMinNights(arrival, ids);
      if (seq !== seqRef.current) return;
      const minimum = Number(answer && answer.minNights) || 0;
      const { form: current, setDeparture: write } = latest.current;
      if (minimum < 1 || current.startDate !== arrival) return;
      if (current.endDate && daysBetween(arrival, current.endDate) >= minimum) { setNote(null); return; }
      write(shiftDate(arrival, minimum));
      setNote({ minNights: minimum, propertyName: answer.propertyName || '', seasonLabel: answer.seasonLabel || '' });
    } catch (_) {
      // The minimum is a convenience: a failed read leaves the dates as the operator typed them.
    }
  }, []);

  const clearNote = useCallback(() => { seqRef.current += 1; setNote(null); }, []);
  return { note, proposeDeparture, clearNote };
}
