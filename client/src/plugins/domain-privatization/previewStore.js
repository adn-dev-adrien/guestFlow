/**
 * previewStore — the latest server preview of the composition (`POST /api/privatizations/quote`), shared by the
 * composition card (which asks for it) and the sleeping counter (which sits in another slot of the page and only
 * reads it). Nothing is computed here: the store holds what the server answered.
 *
 *   publishPreview({ data, pending, failed })   the card publishes each change
 *   resetPreview()                              the card leaves
 *   usePreview()                                → { data, pending, failed }
 */
import { useSyncExternalStore } from 'react';

const EMPTY = { data: null, pending: false, failed: false };
let state = EMPTY;
const listeners = new Set();

export function publishPreview(next) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

export function resetPreview() {
  state = EMPTY;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePreview() {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}
