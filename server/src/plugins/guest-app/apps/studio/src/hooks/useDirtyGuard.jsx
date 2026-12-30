/**
 * The dirty-form guard (CLAUDE.md §6.0: local UI state): a screen with unsaved edits says so, and leaving it — another
 * lodging, another screen, closing the tab — asks first. Screens call `useDirtyGuard(dirty)`; the shell navigates
 * through `useGuardedNavigate()`.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useNavigate } from 'react-router';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';

const GuardContext = createContext(null);

export function DirtyGuardProvider({ children }) {
  const dirty = useRef(false);
  const [pending, setPending] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    const warn = (event) => {
      if (!dirty.current) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  /** Runs `action` at once, or after the operator accepts to lose the unsaved changes. */
  const guarded = useCallback((action) => {
    if (dirty.current) setPending({ action });
    else action();
  }, []);
  const go = useCallback((to) => guarded(() => { dirty.current = false; navigate(to); }), [guarded, navigate]);

  const value = useMemo(() => ({ dirty, go, guarded }), [go, guarded]);
  return (
    <GuardContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={Boolean(pending)}
        title="Quitter sans enregistrer ?"
        message="Les modifications de cet écran seront perdues."
        confirmLabel="Quitter"
        cancelLabel="Rester"
        confirmColor="error"
        onClose={() => setPending(null)}
        onConfirm={() => { const { action } = pending; setPending(null); action(); }}
      />
    </GuardContext.Provider>
  );
}

export function useDirtyGuard(isDirty) {
  const guard = useContext(GuardContext);
  useEffect(() => {
    if (!guard) return undefined;
    guard.dirty.current = Boolean(isDirty);
    return () => { guard.dirty.current = false; };
  }, [guard, isDirty]);
}

export function useGuardedNavigate() {
  const guard = useContext(GuardContext);
  const navigate = useNavigate();
  return guard ? guard.go : navigate;
}

/** The same guard for leaving a part of a screen (another card of the estate map). */
export function useGuardedAction() {
  const guard = useContext(GuardContext);
  return guard ? guard.guarded : runNow;
}

const runNow = (action) => action();
