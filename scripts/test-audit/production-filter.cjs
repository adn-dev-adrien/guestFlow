/**
 * What counts as « production code » for the test redundancy audit
 * (specs/tech/test-redundancy-audit.md rule 2): a source file of the measured package that is not a test, a fixture or a
 * test helper, and not a dependency. Shared by the in-process collector (CommonJS) and the converter (ESM).
 */
const path = require('node:path');

const TEST_DIR = /(^|\/)(tests?|__tests__|__mocks__|__fixtures__|fixtures?|test-utils?|testUtils?|test-helpers?|testing|e2e)\//;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const HELPER_FILE = /(^|\/)(setupTests?|setup|vitest\.setup|testUtils?|test-utils?|[A-Za-z]*(Test|Spec)(Helpers?|Utils?|Builders?|Fixtures?|Harness))\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/**
 * @param {string} absPath  absolute file path
 * @param {string} packageRoot  absolute root of the measured package
 */
function isProduction(absPath, packageRoot) {
  const rel = path.relative(packageRoot, absPath).split(path.sep).join('/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (rel.split('/').includes('node_modules')) return false;
  if (!SOURCE_FILE.test(rel)) return false;
  if (!rel.startsWith('src/') && rel.includes('/')) return false;
  return !(TEST_DIR.test(rel) || TEST_FILE.test(rel) || HELPER_FILE.test(rel));
}

/** The test files of a package are never production; also true for the helpers they load. */
module.exports = { isProduction };
