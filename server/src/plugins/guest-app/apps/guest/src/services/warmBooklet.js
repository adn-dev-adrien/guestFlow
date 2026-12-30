import { api } from './api';

const warmed = new Set();

/** Rule 21 — read every page once so the service worker caches the booklet, photos at mobile size included. */
export function warmBooklet(index, lang) {
  const key = `${lang}:${index.version}`;
  if (warmed.has(key) || typeof navigator === 'undefined' || navigator.onLine === false) return;
  warmed.add(key);
  index.pages.forEach((p, i) => {
    setTimeout(() => {
      api.bookletPage(p.slug).then((page) => {
        const urls = [page.cover, ...(page.blocks || []).flatMap((b) => [b.image, b.before, b.after, b.poster, ...(b.items || []).map((x) => x.image), ...(b.steps || []).flatMap((x) => [x.image, ...(x.images || [])])])]
          .filter(Boolean).map((m) => (m.sizes && (m.sizes[800] || m.sizes[400])) || m.url);
        urls.forEach((url) => { const img = new Image(); img.src = url; });
      }).catch(() => {});
    }, 400 * (i + 1));
  });
}

/** Runs `fn` when the browser is idle (1.5 s timer where `requestIdleCallback` is missing); returns the cleanup. */
export function whenIdle(fn) {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(fn);
    return () => window.cancelIdleCallback(handle);
  }
  const timer = setTimeout(fn, 1500);
  return () => clearTimeout(timer);
}
