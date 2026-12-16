import path from 'node:path';
import { pathToFileURL } from 'node:url';

let prefix;
export function initialize(data) { prefix = data.prefix; }

/** Redirects `@vitest/coverage-v8[/browser]` to the copy installed under the audit's prefix. */
export function resolve(specifier, context, nextResolve) {
  if (prefix && (specifier === '@vitest/coverage-v8' || specifier === '@vitest/coverage-v8/browser')) {
    const entry = specifier.endsWith('/browser') ? 'browser.js' : 'index.js';
    return nextResolve(pathToFileURL(path.join(prefix, 'node_modules', '@vitest', 'coverage-v8', 'dist', entry)).href, context);
  }
  return nextResolve(specifier, context);
}
