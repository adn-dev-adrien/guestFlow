// specs/accounting/finance-channels-and-stays.md rule 18 — two tabs of one page share a pathname: the menu entry of that
// page (same pathname, another query) is a way out of the dirty tab, so the guard asks; the exact address does not.
import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import useDirtyFormGuard from '../useDirtyFormGuard';

test('rule 18: a dirty tab blocks its own page reached without its query, not its exact address', () => {
  window.history.pushState({}, '', '/comptabilite?tab=plan');
  const { unmount } = renderHook(() => useDirtyFormGuard({ draft: { a: 2 }, saved: { a: 1 }, navigate: vi.fn() }));
  expect(window.__guestflowBeforeNavigate('/comptabilite')).toBe(true);
  expect(window.__guestflowBeforeNavigate('/comptabilite?tab=plan')).toBe(false);
  unmount();
  window.history.pushState({}, '', '/');
});
