/**
 * A Studio tab left open across an update asks for hashed chunks the new build no longer has. Vite raises `vite:preloadError` when a lazy
 * chunk cannot be fetched: the page reloads once to pick up the new build (the guest app does the same on a second miss), and a second
 * failure within `LOOP_MS` is left to surface, so a chunk that is really gone never reloads in a loop.
 */

const KEY = 'studio:chunk-reload';
const LOOP_MS = 10000;

export function installChunkReload(win = window, now = () => Date.now()) {
  const onError = (event) => {
    const last = Number(win.sessionStorage.getItem(KEY) || 0);
    if (now() - last < LOOP_MS) return;
    event.preventDefault();
    win.sessionStorage.setItem(KEY, String(now()));
    win.location.reload();
  };
  win.addEventListener('vite:preloadError', onError);
  return () => win.removeEventListener('vite:preloadError', onError);
}
