/**
 * useScreenDraft — the draft of one screen (specs/guest-app/guest-app-studio-subject-interface.md rules 9-10): the flat values the Studio edits, the saved
 * ones they are compared with, `dirty` (Save / Cancel enabled only when the draft differs), `cancel`, `adopt` (a fresh screen from the server — after a save,
 * or an action — optionally keeping what the operator has typed) and `rebase` (a composite field that reads another scope's values moves both sides).
 *
 * A screen that does not save with the bar (`immediate`, `none`) has no draft to compare: `dirty` is always false.
 */
import { useCallback, useMemo, useState } from 'react';
import {
  allFields, differs, isDraftable, payloadOfDraft, valuesOf,
} from '../utils/screenValues';

export default function useScreenDraft(initial) {
  const [screen, setScreen] = useState(initial);
  const [saved, setSaved] = useState(() => valuesOf(initial));
  const [draft, setDraft] = useState(() => valuesOf(initial));

  const fields = useMemo(() => allFields(screen).filter(isDraftable), [screen]);
  const dirty = screen.save === 'bar' && fields.some((field) => differs(field, draft[field.key], saved[field.key]));

  const set = useCallback((key, value) => setDraft((d) => ({ ...d, [key]: value })), []);
  const cancel = useCallback(() => setDraft(saved), [saved]);
  const adopt = useCallback((next, { keepDraft = false } = {}) => {
    const fresh = valuesOf(next);
    setDraft((d) => (keepDraft
      ? Object.fromEntries(Object.entries(fresh).map(([key, value]) => {
        const field = allFields(next).find((f) => f.key === key);
        return [key, field && isDraftable(field) && differs(field, d[key], saved[key]) ? d[key] : value];
      }))
      : fresh));
    setSaved(fresh);
    setScreen(next);
  }, [saved]);
  const rebase = useCallback((patch) => {
    setSaved((s) => ({ ...s, ...patch }));
    setDraft((d) => ({ ...d, ...patch }));
  }, []);
  const payload = useCallback(() => payloadOfDraft(screen, draft), [screen, draft]);

  return {
    screen, draft, saved, dirty, set, cancel, adopt, rebase, payload,
  };
}
