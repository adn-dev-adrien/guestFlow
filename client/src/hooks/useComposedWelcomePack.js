import { useEffect, useState } from 'react';
import { catalogueApi } from '../services/catalogueApi';
import { dateWindowMessage } from '../utils/dateHorizon';
import { isRealIsoDay, localIsoToday } from '../utils/isoDay';

/**
 * useComposedWelcomePack — the welcome pack of a « several properties » fiche, one property at a time (specs/reservations/multi-property-stays.md rule 17).
 *
 * Each property of a multi stay is asked for its own pack, for the people placed there: what the rate of THAT property already covers. Every decision is the
 * server's, as for `useWelcomePack`; the lines come back tagged with their `propertyId`. A privatization has no pack (nothing is offered or pre-selected): the page
 * leaves `enabled` false and no request is sent. A failed request returns no line for its property — a pack that cannot be fetched never blocks the form.
 *
 *   enabled   a brand-new multi fiche
 *   groups    [{ propertyId, adults, children }] — the properties included and the people placed in each (the server's option groups)
 *   context   platform, startDate, endDate, checkInTime, checkOutTime (the same as `useWelcomePack`)
 */
export default function useComposedWelcomePack({
  enabled = false, groups = [], today = localIsoToday(), platform, startDate, endDate, checkInTime, checkOutTime,
} = {}) {
  const [lines, setLines] = useState([]);
  const groupsKey = groups.map((g) => `${g.propertyId}:${g.adults}:${g.children}`).join('|');

  useEffect(() => {
    const unsendable = [startDate, endDate].some((d) => d && (!isRealIsoDay(d) || dateWindowMessage(d, today)));
    if (!enabled || groups.length === 0 || unsendable) {
      setLines((prev) => (prev.length === 0 ? prev : []));
      return undefined;
    }
    let active = true;
    (async () => {
      const answers = await Promise.all(groups.map(async (group) => {
        try {
          const res = await catalogueApi.getWelcomePack(group.propertyId, {
            platform, startDate, endDate, checkInTime, checkOutTime, adults: group.adults, children: group.children, teens: 0,
          });
          return (Array.isArray(res?.lines) ? res.lines : []).map((line) => ({ ...line, propertyId: Number(group.propertyId) }));
        } catch {
          return [];
        }
      }));
      if (active) setLines(answers.flat());
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, groupsKey, today, platform, startDate, endDate, checkInTime, checkOutTime]);

  return lines;
}
