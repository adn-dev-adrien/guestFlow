/**
 * `node --import` entry that lets Vitest find `@vitest/coverage-v8` in the audit's own prefix
 * (specs/tech/test-redundancy-audit.md rule 2): the package under test keeps its `node_modules` untouched. The prefix comes from
 * `TEST_AUDIT_PROVIDER_PREFIX`; only the bare specifier `@vitest/coverage-v8` (and its `/browser` entry) is redirected.
 */
import { register } from 'node:module';

register('./provider-hooks.mjs', import.meta.url, { data: { prefix: process.env.TEST_AUDIT_PROVIDER_PREFIX } });
