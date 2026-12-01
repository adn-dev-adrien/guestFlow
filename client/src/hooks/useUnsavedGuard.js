/**
 * useUnsavedGuard — the unsaved-changes guard of a booking fiche (reservation fiche, session fiche):
 * one hook for the three ways of leaving and the one prompt they share.
 * specs/resources/outside-booking-fiche-page.md rule 22.
 *
 *  - in-app navigation (sidebar, links): `window.__guestflowBeforeNavigate`, while dirty;
 *  - browser back/forward (specs/design-system/ui-review-2026-10-19-operations.md rules 26, 40): the interceptor of
 *    utils/backGuard.js asks this handler before the router moves, and puts back the entry it answers, the one
 *    the fiche stands on (read here: on a pop the browser's URL has already moved);
 *  - reload, closed tab, pull-to-refresh (rule 41): `beforeunload`.
 *
 * Params:
 *   isDirty                 boolean                the fiche has unsaved edits
 *   save                    (action) => Promise    saves, then runs `action` (« Enregistrer et quitter »)
 *   saveDisabledReason?     string | null          why « Enregistrer et quitter » is disabled right now
 *
 * Returns:
 *   requestLeave(action)    runs `action` at once when clean, else asks first
 *   releaseGuard()          the edits were just saved and the page is about to leave: nothing stops the leaving back/forward
 *                           entry even though the form's state has not caught up (until the next edit)
 *   dialog                  the `UnsavedChangesDialog` element — render it once in the page
 */
import { createElement, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { holdGuardSlot } from '../utils/backGuard';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';

export default function useUnsavedGuard({ isDirty, save, saveDisabledReason = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const pendingLeaveActionRef = useRef(null);
  const isDirtyRef = useRef(false);
  const releasedRef = useRef(false);
  isDirtyRef.current = isDirty && !releasedRef.current;
  useEffect(() => { releasedRef.current = false; }, [isDirty]);

  const leavingByBackRef = useRef(false);
  useEffect(() => {
    if (!isDirty) return undefined;
    leavingByBackRef.current = false;
    const keep = { state: window.history.state, url: window.location.href };
    return holdGuardSlot('__guestflowBeforeBack', () => {
      if (!isDirtyRef.current || leavingByBackRef.current) return null;
      pendingLeaveActionRef.current = () => {
        leavingByBackRef.current = true;
        navigate(-1);
      };
      setOpen(true);
      return keep;
    });
  }, [isDirty, navigate, location]);

  useEffect(() => {
    if (!isDirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  useEffect(() => {
    const guardHandler = (targetPath) => {
      if (!isDirty) return false;
      if (!targetPath || targetPath === window.location.pathname) return false;
      pendingLeaveActionRef.current = () => navigate(targetPath);
      setOpen(true);
      return true;
    };

    window.__guestflowBeforeNavigate = guardHandler;
    return () => {
      if (window.__guestflowBeforeNavigate === guardHandler) {
        delete window.__guestflowBeforeNavigate;
      }
    };
  }, [isDirty, navigate]);

  const requestLeave = (action) => {
    if (!isDirty) {
      action();
      return;
    }
    pendingLeaveActionRef.current = action;
    setOpen(true);
  };

  const releaseGuard = () => {
    releasedRef.current = true;
    isDirtyRef.current = false;
  };

  const takePending = () => {
    setOpen(false);
    const action = pendingLeaveActionRef.current;
    pendingLeaveActionRef.current = null;
    return action;
  };

  const dialog = createElement(UnsavedChangesDialog, {
    open,
    onStay: () => setOpen(false),
    onDiscard: () => {
      const action = takePending();
      if (action) action();
    },
    onSaveAndQuit: async () => {
      const action = takePending();
      await save(action);
    },
    saveDisabledReason,
  });

  return { requestLeave, releaseGuard, dialog };
}
