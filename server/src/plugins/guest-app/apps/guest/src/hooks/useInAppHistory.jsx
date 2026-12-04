/**
 * useInAppHistory — how far the guest has moved inside the app since it opened (specs/guest-app/guest-app-feedback-4-14.md rule 11). `InAppHistory` is rendered
 * once under the router and counts the screens opened by a push (a replace opens none, a pop closes one); `hasPreviousScreen()` says whether a back arrow
 * can step back to a screen of the app. A screen opened directly (a link from an e-mail, a reload) starts at zero: its arrow goes to the screen's parent.
 */
import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router';

let depth = 0;

export const hasPreviousScreen = () => depth > 0;

/** Test seam: forget what was counted. */
export const resetInAppHistory = () => { depth = 0; };

export function InAppHistory() {
  const location = useLocation();
  const type = useNavigationType();
  useEffect(() => {
    if (type === 'PUSH') depth += 1;
    else if (type === 'POP') depth = Math.max(0, depth - 1);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
