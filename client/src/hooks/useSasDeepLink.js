import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { readSasDeepLink } from '../utils/sasDeepLink';

/**
 * Opens a SAS from a push notification's deep link, then clears the params (history replace) so a refresh or
 * back doesn't reopen it (specs/guest-app/pwa-push-notifications.md §3.3 rule 10,
 * specs/resources/resource-ignition-and-session-push.md rule 8).
 *
 * Props:
 *   onLink   (link) => void   called with `readSasDeepLink`'s result; keep it stable (useCallback)
 *   idParam  query param naming the record, default `reservationId`; null when the page knows the record itself
 *   modes    SAS modes the page opens, default arrival + departure
 *   enabled  false → the params are cleared without opening anything (the SAS isn't offered), default true
 */
export default function useSasDeepLink({
  onLink, idParam = 'reservationId', modes, enabled = true,
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const link = readSasDeepLink(searchParams, { idParam, modes });
    if (!link) return;
    if (enabled) onLink(link);
    const next = new URLSearchParams(searchParams);
    next.delete('sas');
    if (idParam) next.delete(idParam);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, onLink, idParam, modes, enabled]);
}
