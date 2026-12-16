/**
 * The words a server test uses to read the plugin set without naming a plugin — one list for two readers
 * (specs/plugins/plugin-removal-resilience.md rule 33 (c)): the static guard of rules 3, 4, 18, 19, 25, 27, 31, 32
 * (`server/src/tests/plugin-removal-matrix.unit.test.js`) builds its patterns from the pieces below, and the selection of a cell
 * (`scripts/plugin-removal-selection.mjs`) runs every test file that contains one of `GENERIC_PLUGIN_TOKENS`. A token added
 * here widens the guard and the selection together. CommonJS so the CommonJS tests and the ES module script both load it.
 */

/** The helpers that say « this test needs these plugins » (`server/src/plugins/sdk/testing.js`). */
const GUARD_FUNCTIONS = ['requirePlugins', 'missingPlugins', 'skipWithout'];

/** What loads a plugin's code or manifest from an id the test holds. */
const LOADER_FUNCTIONS = ['readSourceManifest', 'buildPackage', 'applyPluginSchema', 'findPlugin'];

/** The fixture that builds a fake plugin package: it only means something where a shipped id can be installed. */
const PACKAGES_FIXTURE = 'pluginPackagesFixture';

/** `require('../plugins')` / `require('./plugins')` — the module list of the tree, whatever the relative depth. */
const PLUGIN_LIST_REQUIRE = "require\\(\\s*['\"]\\.\\.?/plugins['\"]\\s*\\)";

// The guard helpers `requirePlugins` / `skipWithout` are not here: a test that calls them names the plugins it needs, which
// criterion (a) reads; `missingPlugins` also reads the set itself.
const WORD_TOKENS = [
  'missingPlugins',
  'skipWithoutAnyPlugin',
  'skipWithoutWholeCatalogue',
  ...LOADER_FUNCTIONS,
  PACKAGES_FIXTURE,
  'listPlugins',
  'shippedPlugins',
  'PLUGIN_CATALOG',
  'PLUGIN_IDS',
  'pluginsController',
  'registerAll',
  'bundledModules',
];

/**
 * `applyPluginSchema(db, 'guest-app')` names its plugin in a string literal, which criterion (a) already reads: it is generic
 * unless its second argument is exactly one plain `'x'`, `"x"` or `` `x` `` (no interpolation, no concatenation: `'p-' + id` and
 * `` `p-${id}` `` build the id at run time), or when the call has fewer than two arguments.
 */
const SCHEMA_CALL_NOT_LITERAL = /\bapplyPluginSchema\((?!\s*[^,()]+,\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`$]*`)\s*[,)])/;

/** Every regular expression that marks a test file as reading the plugin set generically. */
const GENERIC_PLUGIN_TOKENS = [
  ...WORD_TOKENS.filter((word) => word !== 'applyPluginSchema').map((word) => new RegExp(`\\b${word}\\b`)),
  SCHEMA_CALL_NOT_LITERAL,
  new RegExp(PLUGIN_LIST_REQUIRE),
  /plugins\/(?:loader|host)['"`]/,
  // A walk over the plugin folders: `readdirSync(PLUGINS_DIR …)`, `readdirSync(path.join(__dirname, '..', 'plugins') …)`, or a
  // file that names the `plugins` folder as a string next to a `readdirSync`.
  /\breaddirSync\(\s*[^,)]*plugins/i,
  /^(?=[\s\S]*\breaddirSync\b)[\s\S]*['"]plugins['"]/,
  // A test that boots the whole app registers every shipped plugin: in-process (`require('../index')` from the tests folder) or
  // through the input-shape child (`server/src/tests/inputShapeApp.js` forks `inputShapeAppChild.js`), which no require follows.
  /\binputShapeAppChild\b/,
  /require\(\s*['"](?:\.\.\/)+index(?:\.js)?['"]\s*\)/,
  // …or as a separate process started on the app's entry (`spawn(process.execPath, ['src/index.js'])`).
  /['"`](?:\.\/)?(?:server\/)?src\/index(?:\.js)?['"`]/,
];

/**
 * The modules of `server/src/plugins/` that give access to the whole set, whatever relative path a test reaches them by
 * (`../../loader`, `../plugins/host`): the selection resolves every relative specifier and compares the target. Not read by the
 * static guard, which keeps its own patterns.
 */
const GENERIC_PLUGIN_MODULES = ['loader', 'host', 'index'];

module.exports = { GUARD_FUNCTIONS, LOADER_FUNCTIONS, PACKAGES_FIXTURE, PLUGIN_LIST_REQUIRE, GENERIC_PLUGIN_TOKENS, GENERIC_PLUGIN_MODULES };
