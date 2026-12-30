// Test runner setup — auto-loaded by Vitest before each test file
// Extends Vitest's `expect` with the
// `@testing-library/jest-dom` DOM matchers (`toBeInTheDocument`, `toBeDisabled`, …) —
// the same auto-load CRA's `react-scripts test` used to do under the hood.
import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';

// specs/tech/server-test-isolation.md rule 17 — `findBy*` / `waitFor` wait up to 5 s (1 s by default), well inside the 30 s
// test budget of vitest.config.js: a loaded runner answers late, never wrongly. An explicit `{ timeout }` still wins.
configure({ asyncUtilTimeout: 5000 });

// jsdom 30.1 hands a focus event the Document as its `relatedTarget` when nothing was focused
// before; browsers hand `null`. MUI's FocusTrap keeps that value to give focus back on close and
// calls `.focus()` on it — which a Document does not have, so every dialog test crashed on unmount.
// Restore the browser behaviour rather than pinning jsdom.
const relatedTarget = Object.getOwnPropertyDescriptor(FocusEvent.prototype, 'relatedTarget');
Object.defineProperty(FocusEvent.prototype, 'relatedTarget', {
  ...relatedTarget,
  get() {
    const target = relatedTarget.get.call(this);
    return target instanceof Document ? null : target;
  },
});

// jsdom 31.1 ships `matchMedia`, answered for a 1024 px window: every page rendered its compact layout. Without it, as before,
// the suite sees the desktop layout and a test that needs a width stubs its own. Its `setPointerCapture` throws on the pointers of
// `fireEvent`, which jsdom does not know as active; a browser knows them.
delete window.matchMedia;
delete Element.prototype.setPointerCapture;
