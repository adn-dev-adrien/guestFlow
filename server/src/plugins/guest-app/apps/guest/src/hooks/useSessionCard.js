/**
 * useSessionCard — « Ma séance » of « Mon bain », read again every minute so its state and countdown follow the booking
 * (specs/guest-app/guest-app-bath-session-access.md rule 10). Idle for a lodging (`enabled` false).
 *
 * Returns `{ current, refresh }`: the freshest card (the last read, else the one `/me` carried) and a function that reads it again at once.
 */
import { useEffect, useState } from 'react';
import { useLoad } from './useLoad';
import { useSession } from './useSession';
import { api } from '../services/api';

const READ_MS = 60 * 1000;

export function useSessionCard(enabled) {
  const { me, lang } = useSession();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), READ_MS);
    return () => clearInterval(timer);
  }, [enabled]);
  const card = useLoad(() => (enabled ? api.sessionCard() : Promise.resolve(null)), [enabled, tick, lang, me.mode]);
  return { current: enabled ? (card.data || me.session || null) : null, refresh: () => setTick((n) => n + 1) };
}
