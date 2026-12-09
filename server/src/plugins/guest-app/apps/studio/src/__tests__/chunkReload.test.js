// specs/guest-app/guest-app-studio-subject-interface.md rule 31 (December loop, studio-5) — a Studio tab left open across an update reloads once when a lazy chunk is gone (`vite:preloadError`),
// and never in a loop.
import { describe, expect, it, vi } from 'vitest';
import { installChunkReload } from '../utils/chunkReload';

function fakeWindow() {
  const listeners = {};
  const store = {};
  return {
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    location: { reload: vi.fn() },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    fire: () => { const event = { preventDefault: vi.fn() }; listeners['vite:preloadError'](event); return event; },
    listeners,
  };
}

describe('installChunkReload', () => {
  it('reloads once on a missing chunk and keeps the error from surfacing', () => {
    const win = fakeWindow();
    installChunkReload(win, () => 100000);
    const event = win.fire();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it('does not loop: a second miss right after the reload is left to surface, a later one reloads again', () => {
    const win = fakeWindow();
    let t = 100000;
    installChunkReload(win, () => t);
    win.fire();
    t = 101000;
    const second = win.fire();
    expect(second.preventDefault).not.toHaveBeenCalled();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    t = 200000;
    win.fire();
    expect(win.location.reload).toHaveBeenCalledTimes(2);
  });

  it('returns a function that removes the listener', () => {
    const win = fakeWindow();
    installChunkReload(win)();
    expect(win.listeners['vite:preloadError']).toBeUndefined();
  });
});
