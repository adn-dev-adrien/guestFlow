/**
 * useReturnTo — where the operator came from (specs/emails/guest-email-texts-made-simple.md rule 57).
 * Generic: pairs with `utils/withReturnTo`, which writes `location.state.from` on the way in.
 *
 * @param {string} fallback  where « Retour » leads when the page was opened with no origin (an address
 *                           typed, a link opened in a new tab)
 * @returns {string} an in-app path (with its query and hash)
 */
import { useLocation } from 'react-router';

// Only an in-app path is believed: `//host` and anything not starting with `/` fall back.
const isInAppPath = (value) => typeof value === 'string' && /^\/(?!\/)/.test(value);

export default function useReturnTo(fallback) {
  const location = useLocation();
  const from = location.state && location.state.from;
  return isInAppPath(from) ? from : fallback;
}
