/**
 * A lazy screen that can be asked again. `React.lazy` keeps a rejected import for good, so a chunk missed offline would fail on
 * every retry; `retry()` swaps in a fresh `lazy` and `preload()` warms the browser's module cache (a failure there is silent).
 *
 * Rendered through `ChunkBoundary`, which reads `chunk.Component` afresh on every attempt.
 */
import { lazy } from 'react';

export function lazyChunk(factory) {
  const chunk = {
    Component: lazy(factory),
    retry() { chunk.Component = lazy(factory); },
    preload() { return factory().catch(() => null); },
  };
  return chunk;
}
