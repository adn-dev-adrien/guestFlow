/**
 * Which server test files a removal cell runs (specs/plugins/plugin-removal-resilience.md rule 33). A test can only change
 * verdict once plugin P is gone if it reaches P, so a cell runs the files of the server suite that match at least one of:
 *
 *   (a) it, or a test fixture it loads (relative `require`/`import`, transitively, to the non-test files of any `tests/` folder),
 *       names a removed plugin: the id as a whole token, one of its route prefixes, one of the tables of its erasure
 *       declaration;
 *   (b) it belongs to a surviving plugin whose production code (outside its `tests/`) names a removed plugin by the forms of (a)
 *       (a soft dependency such as `registry.isLive('linen')`): the plugin's whole test folder. The `requires` dependants are
 *       already in the removed set, the cascade having taken them out;
 *   (c) it, or such a fixture, reads the plugin set generically: one of `GENERIC_PLUGIN_TOKENS`, the list the static guard of rules 3, 4, 18, 19,
 *       25, 27, 31, 32 is built from.
 *
 * The files of the removed plugins themselves are not run (their folders are gone). `selectTests` is pure on a tree, a removed
 * set and the footprints (`routes <id>` output) read before the removal; `testCommand` turns the selection into the package's own
 * `npm test` command line, so the preload, the shard-free runner and the reporters are exactly those of the full run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
/** The tokens of criterion (c): one list, imported by the static guard as well. */
export const { GENERIC_PLUGIN_TOKENS, GENERIC_PLUGIN_MODULES } = require('./plugin-removal-tokens.cjs');

const BABEL_OPTIONS = { sourceType: 'unambiguous', errorRecovery: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins: ['jsx'] };
let parser;
/** → `@babel/parser` as `client/node_modules` ships it (the audit's own lookup, `scripts/test-audit/tools.mjs`), or null when it is not installed. */
function babelParser() {
  if (parser === undefined) {
    try {
      parser = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'package.json'))('@babel/parser');
    } catch {
      parser = null;
    }
  }
  return parser;
}

/**
 * → `source` without its comments (line, block and JSDoc comments), string, template and regular-expression literals kept: a comment
 * never executes, so a plugin named only there cannot make a test reach it. The comment ranges come from a real parse
 * (`@babel/parser`, error recovery on), so no quote in a regex, nested template or `/*` in a regex can hide code. When the parse
 * throws or reports an error, or the parser is not installed, the raw source is returned: that over-selects, which is safe.
 */
export function stripComments(source) {
  const babel = babelParser();
  if (!babel) return source;
  let ast;
  try {
    ast = babel.parse(source, BABEL_OPTIONS);
  } catch {
    return source;
  }
  if (ast.errors?.length) return source;
  let out = '';
  let from = 0;
  ast.comments.forEach((comment) => {
    out += `${source.slice(from, comment.start)} `;
    from = comment.end;
  });
  return out + source.slice(from);
}

const SPEC_PATH = /\bspecs\/[A-Za-z0-9_./-]*\.md\b/g;
/** → the text criteria are matched on: comments and `specs/…/*.md` citations (a spec's file name is not a plugin the test reaches) removed. */
export const matchable = (source) => stripComments(source).replace(SPEC_PATH, ' ');

const TEST_GLOBS = ['"src/tests/**/*.test.js"', '"src/plugins/**/tests/*.test.js"'];
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wholeToken = (word) => new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(word)}(?![A-Za-z0-9_-])`);

/** → the test files of the server suite, as paths relative to `server/` (what `npm test`'s two globs match). */
export function serverTestFiles(root) {
  const base = path.join(root, 'server');
  const out = [];
  const walk = (dir, inTests) => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full, inTests || entry.name === 'tests');
      } else if (entry.name.endsWith('.test.js') && (inTests || dir.endsWith(`${path.sep}tests`))) {
        out.push(path.relative(base, full).split(path.sep).join('/'));
      }
    });
  };
  walk(path.join(base, 'src', 'tests'), true);
  const plugins = path.join(base, 'src', 'plugins');
  fs.readdirSync(plugins, { withFileTypes: true }).filter((d) => d.isDirectory()).forEach((d) => {
    const walkPlugin = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (!entry.isDirectory()) return;
      if (entry.name === 'tests') {
        fs.readdirSync(full, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.test.js'))
          .forEach((f) => out.push(path.relative(base, path.join(full, f.name)).split(path.sep).join('/')));
      } else if (entry.name !== 'node_modules') walkPlugin(full);
    });
    walkPlugin(path.join(plugins, d.name));
  });
  return [...new Set(out)].sort();
}

/**
 * A route as the pattern a test writes it with: `:param` segments and template holes match anything without a quote or a space, and the
 * route ends where a path segment would go on (so `/api/laundry` is not `/api/laundryx`). A mount is a prefix, a route is exact.
 */
export function routePattern(route) {
  const body = route.split('/').map((segment) => (segment.startsWith(':') ? '[^\'"`\\s/]+' : escapeRe(segment))).join('/');
  return new RegExp(`${body}(?![A-Za-z0-9_-])`);
}

const CODE_FILE = /\.(?:js|cjs|mjs)$/;
const RELATIVE_SPECIFIER = /(?:\brequire\(\s*|\bimport\(\s*|\bfrom\s+|\bimport\s+)['"](\.{1,2}\/[^'"]*|\.{1,2})['"]/g;

/** → the file a relative specifier of `fromFile` points to (extension and `index` resolved), or null. Paths are absolute. */
function resolveRelative(fromFile, specifier) {
  const target = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [target, `${target}.js`, `${target}.cjs`, `${target}.mjs`, path.join(target, 'index.js')];
  return candidates.find((c) => CODE_FILE.test(c) && fs.existsSync(c) && fs.statSync(c).isFile()) || null;
}

const specifiersOf = (source) => [...source.matchAll(RELATIVE_SPECIFIER)].map((m) => m[1]);
// A test fixture (a non-test file under a `tests/` folder) or a script module (under a `scripts/` folder, outside `src/`): a
// test that loads `scripts/price-gate/recompute.js` reaches whatever that module reads, `listPlugins()` included. Judged on
// the path inside the tree, so a sandbox or a TMPDIR whose own path holds `src`, `tests` or `scripts` changes nothing.
const isFixture = (file, root) => {
  if (!CODE_FILE.test(file) || file.endsWith('.test.js')) return false;
  const parts = path.relative(root, file).split(path.sep);
  return parts.includes('tests') || (parts.includes('scripts') && !parts.includes('src'));
};

/** → the root of the tree a server test file belongs to (the folder holding its `server/`), when the caller gives none. */
const treeRootOf = (file) => {
  const parts = file.split(path.sep);
  const at = parts.lastIndexOf('server');
  return at > 0 ? parts.slice(0, at).join(path.sep) || path.sep : path.dirname(file);
};

/**
 * → the test fixtures a test file loads, transitively (rule 33 (a), (c)): the non-test `.js`/`.cjs`/`.mjs` files under a `tests/`
 * folder reached through relative `require`/`import`. Production files are not followed. Paths are absolute.
 */
export function fixtureClosure(file, read = (f) => fs.readFileSync(f, 'utf8'), root = treeRootOf(file)) {
  const seen = new Set();
  const queue = [file];
  while (queue.length) {
    const current = queue.pop();
    specifiersOf(read(current)).forEach((spec) => {
      const target = resolveRelative(current, spec);
      if (target && isFixture(target, root) && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    });
  }
  return [...seen].sort();
}

/** → the production code files of a plugin (outside its `tests/` folders), as absolute paths. */
function productionFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === 'node_modules' ? [] : productionFiles(full);
    return CODE_FILE.test(entry.name) ? [full] : [];
  });
}

/**
 * @param {string} root the tree the suite runs in
 * @param {string[]} removed the plugin ids taken out, `requires` cascade included
 * @param {Record<string, {mounts: string[], routes: string[], webhooks: string[], tables: string[]}>} footprints `routes <id>` of each removed id
 * @returns {{ file: string, criteria: string[] }[]} the files to run, with what selected each
 */
export function selectTests(root, removed, footprints) {
  const pluginsDir = path.join(root, 'server', 'src', 'plugins');
  const survivors = fs.readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(pluginsDir, d.name, 'manifest.json')) && !removed.includes(d.name)).map((d) => d.name);

  const matchers = [];
  removed.forEach((id) => {
    matchers.push({ label: `names ${id}`, test: wholeToken(id) });
    const fp = footprints[id] || {};
    const prefixes = [...new Set([...(fp.mounts || []), ...(fp.routes || []), ...(fp.webhooks || [])])].filter((p) => p.split('/').filter(Boolean).length >= 2);
    prefixes.forEach((p) => matchers.push({ label: `${id} route ${p}`, test: routePattern(p) }));
    (fp.tables || []).forEach((t) => matchers.push({ label: `${id} table ${t}`, test: wholeToken(t) }));
  });
  const named = matchers.slice();
  GENERIC_PLUGIN_TOKENS.forEach((re) => matchers.push({ label: `reads the plugin set (${re.source.includes('readdirSync') ? 'readdirSync of the plugin folders' : re.source.replace(/\\b/g, '')})`, test: re, generic: true }));

  const hostTargets = GENERIC_PLUGIN_MODULES.map((m) => path.join(pluginsDir, m));
  const readsHost = (file, source) => specifiersOf(source).some((spec) => {
    const target = resolveRelative(file, spec);
    return target && hostTargets.includes(target.replace(/\.(?:js|cjs|mjs)$/, ''));
  });

  const sources = new Map();
  const read = (file) => {
    if (!sources.has(file)) sources.set(file, matchable(fs.readFileSync(file, 'utf8')));
    return sources.get(file);
  };
  /** → the labels `file` meets, generic ones folded into one. */
  const labelsOf = (file) => {
    const source = read(file);
    const out = matchers.filter((m) => !m.generic && m.test.test(source)).map((m) => m.label);
    const generic = matchers.filter((m) => m.generic && m.test.test(source)).map((m) => m.label);
    if (readsHost(file, source)) generic.push('reads the plugin set (loader)');
    if (generic.length) out.push(generic[0] + (generic.length > 1 ? ` +${generic.length - 1}` : ''));
    return out;
  };

  const namingFolders = new Map();
  survivors.forEach((id) => {
    const hit = productionFiles(path.join(pluginsDir, id)).map((f) => ({ f, label: named.find((m) => m.test.test(read(f)))?.label })).find((e) => e.label);
    if (hit) namingFolders.set(id, `folder of ${id}, whose code uses a removed plugin (${hit.label}, ${path.relative(root, hit.f).split(path.sep).join('/')})`);
  });

  const selected = [];
  serverTestFiles(root).forEach((file) => {
    const owner = (/^src\/plugins\/([^/]+)\//.exec(file) || [])[1];
    if (owner && removed.includes(owner)) return;
    const full = path.join(root, 'server', file);
    const criteria = [];
    if (owner && namingFolders.has(owner)) criteria.push(namingFolders.get(owner));
    criteria.push(...labelsOf(full));
    fixtureClosure(full, read, root).forEach((fixture) => {
      const via = path.relative(path.join(root, 'server'), fixture).split(path.sep).join('/');
      labelsOf(fixture).forEach((label) => criteria.push(`${label} (fixture ${via})`));
    });
    if (criteria.length) selected.push({ file, criteria });
  });
  return selected;
}

/**
 * → `npm --prefix server test`'s own command line with the two globs replaced by the selected files (`null` keeps the globs: the whole suite),
 * same preload, reporters and concurrency; `capMs` replaces its `--test-timeout` (rule 36: node's own cap ignores GUESTFLOW_TEST_FILE_CAP_MS).
 */
export function testCommand(serverPackageJson, files, capMs, concurrency = null) {
  const script = serverPackageJson.scripts?.test || '';
  const tail = TEST_GLOBS.join(' ');
  if (!script.startsWith('node --test ') || !script.endsWith(tail)) throw new Error('the `test` script of server/package.json no longer ends with the two test globs');
  // An empty list would fall back to node's own discovery, which also picks up fixtures named `test-*.js`.
  if (files && !files.length) throw new Error('no test file selected: the selection is empty');
  if (!/ --test-timeout=\d+ /.test(script)) throw new Error('the `test` script of server/package.json no longer sets --test-timeout');
  const head = script.slice(0, -tail.length).replace(/ --test-timeout=\d+ /, ` --test-timeout=${capMs} `);
  return `${concurrency ? head.replace(/ --test-concurrency=\d+ /, ` --test-concurrency=${concurrency} `) : head}${files ? files.map((f) => `"${f}"`).join(' ') : tail}`;
}
