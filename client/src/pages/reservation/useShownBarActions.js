import { useEffect, useState } from 'react';

const idOf = (c) => `${c.pluginId}:${c.key}`;

/**
 * The `reservation.barActions` to draw for one stay (specs/plugins/plugins-phase-1-sdk.md rule 13): a contribution with `load(reservationId)`
 * shows only while it answers truthy, a failing one stays hidden; the others always show. Read again when `refreshKey` changes.
 */
export default function useShownBarActions(barActions, reservationId, refreshKey) {
  const [probe, setProbe] = useState({ reservationId: null, shown: {} });
  const keys = barActions.map(idOf).join(',');
  useEffect(() => {
    if (!reservationId) return undefined;
    let cancelled = false;
    Promise.all(barActions.filter((c) => c.load).map((c) => Promise.resolve()
      .then(() => c.load(reservationId))
      .then((answer) => [idOf(c), Boolean(answer)], () => [idOf(c), false])))
      .then((answers) => { if (!cancelled) setProbe({ reservationId, shown: Object.fromEntries(answers) }); });
    return () => { cancelled = true; };
  }, [reservationId, keys, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return barActions.filter((c) => !c.load || (probe.reservationId === reservationId && probe.shown[idOf(c)]));
}
