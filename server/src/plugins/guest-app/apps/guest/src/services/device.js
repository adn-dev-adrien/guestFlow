/**
 * What the app keeps on the device (specs/guest-app/guest-app.md rules 4, 9, 32, 52): the stay link to re-exchange when
 * a session ends, the lodging poster code for the visitor fallback, the guest's language and day / night
 * choice, the visit count of the install card, the cart (local UI state) and, since specs/guest-app/guest-app-feedback-4-14.md rule 9, the new tiles
 * the guest already tapped.
 */

const KEY = 'gf-guest';

function storage() {
  try { return window.localStorage; } catch { return null; }
}

function readAll() {
  const s = storage();
  if (!s) return {};
  try { return JSON.parse(s.getItem(KEY) || '{}') || {}; } catch { return {}; }
}

function writeAll(value) {
  const s = storage();
  if (!s) return;
  try { s.setItem(KEY, JSON.stringify(value)); } catch { /* storage full or denied: the app still works this visit */ }
}

const TAPPED = 'tappedTiles';

/**
 * Rule 9 — the tiles marked « new » that this device has tapped, kept by tile key and the `newUntil` the server named (a tile that
 * opens again on another day is new again); an entry whose day is over is dropped on the next write.
 */
export const tappedTiles = {
  has: (key, newUntil) => (readAll()[TAPPED] || []).includes(`${key}|${newUntil}`),
  add: (key, newUntil) => {
    const all = readAll();
    const alive = (all[TAPPED] || []).filter((entry) => Date.parse(entry.split('|')[1]) > Date.now());
    all[TAPPED] = [...new Set([...alive, `${key}|${newUntil}`])];
    writeAll(all);
  },
};

export const device = {
  get: (name) => readAll()[name],
  set: (name, value) => {
    const all = readAll();
    if (value === undefined || value === null) delete all[name];
    else all[name] = value;
    writeAll(all);
  },
  /** Drops every entry whose name passes `test` (the carts of past stays). */
  forget: (test) => {
    const all = readAll();
    const kept = Object.fromEntries(Object.entries(all).filter(([name]) => !test(name)));
    if (Object.keys(kept).length !== Object.keys(all).length) writeAll(kept);
  },
};
