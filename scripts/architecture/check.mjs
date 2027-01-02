/**
 * The blocking part of `npm run docs:check` (specs/tech/architecture-docs-site.md rules 2–5).
 * Pure functions: they take the model, the analysis and the specs, and return actionable messages.
 */
import { CODE_EXT, globToRegExp, RELATIVE_BASES, resolveExact } from './specs.mjs';

/** Statuses for which a dead §4 path blocks (rule 4); every other status only warns. */
export const BLOCKING_STATUSES = new Set(['Approved', 'Implemented']);

/**
 * Cited tokens that never name a tracked file: runtime output, build output, the private `solio-site` theme, and
 * `changelog.d/` fragments (the release folds and deletes them, so a spec that cites one is dead at the next release).
 * A segment is exempt only when it is the whole name (`build/`, not `build.mjs`); `build/` and `dist/` only under the
 * folders that produce them (the clients and the guest/studio apps).
 */
const NOT_TRACKED = new RegExp(
  '^changelog\\.d\\/'
  + '|^integrations\\/wordpress\\/solio-site\\/'
  + '|(?:^|\\/)(?:node_modules|\\.build|\\.auth|test-results|playwright-report(?:-[\\w-]+)?)(?:\\/|$)'
  + '|^(?:client|control-plane\\/client|server\\/src\\/plugins\\/[\\w-]+\\/apps\\/[\\w-]+)\\/(?:build|dist)(?:\\/|$)'
  + '|(?:^|\\/)\\.last-run\\.json$',
);

/** The first segments that anchor a token to the repository root: those paths are unambiguous, so a dead one is a fact. */
const ANCHORS = new Set(['server', 'client', 'scripts', 'specs', 'docs', 'integrations', 'control-plane', 'deploy', 'changelog.d', 'versions.d', '.github', '.claude']);

/** True for a path written from the repository root (`server/src/…`), false for `routes/x.js` or a bare file name. */
export const isAnchored = (token) => ANCHORS.has(token.split('/')[0]) && token.includes('/');

/** A component's global id: `<container>/<id>` (also its view id in the site and its hash). */
export const componentKey = (c) => `${c.container}/${c.id}`;

const compile = (globs = []) => globs.map((g) => globToRegExp(g));

/**
 * Rule 2 — which component owns each analysed file.
 *
 * A file is claimed by every component whose `paths` match it and whose `except` do not. One claimant: its owner. Several:
 * the file fails, unless all claimants sit in the same container and that container declares a `precedence` list naming every
 * one of them — then the claimant declared first owns the file. Two components in different containers, or in a container
 * with no declared order (or not named in it), never resolve by themselves.
 * @param {string[]} files
 * @param {Array<{id:string, container:string, paths?:string[], except?:string[]}>} components
 * @param {Record<string, string[]>} [precedence]  container id → component ids, winner first
 */
export function mapFiles(files, components, precedence = {}) {
  const compiled = components.map((c) => ({ id: componentKey(c), container: c.container, local: c.id, inc: compile(c.paths), exc: compile(c.except) }));
  const owner = new Map();
  const unmapped = [];
  const multiple = [];
  for (const f of files) {
    const hits = compiled.filter((c) => c.inc.some((r) => r.test(f)) && !c.exc.some((r) => r.test(f)));
    if (hits.length === 0) { unmapped.push(f); continue; }
    if (hits.length === 1) { owner.set(f, hits[0].id); continue; }
    const order = precedence[hits[0].container];
    const ranked = order && hits.every((h) => h.container === hits[0].container && order.includes(h.local))
      ? [...hits].sort((x, y) => order.indexOf(x.local) - order.indexOf(y.local))
      : null;
    if (ranked) owner.set(f, ranked[0].id);
    else multiple.push({ file: f, components: hits.map((h) => h.id) });
  }
  return { owner, unmapped, multiple };
}

/** Rule 2 messages. */
export function checkMapping(mapping) {
  const errors = [];
  for (const f of mapping.unmapped) errors.push(`✗ ${f}\n  belongs to no component.\n  → add a path glob covering it to the right component in docs/architecture/model.mjs`);
  for (const m of mapping.multiple) errors.push(`✗ ${m.file}\n  belongs to ${m.components.length} components (${m.components.join(', ')}).\n  → narrow the globs (or add an \`except\`) in docs/architecture/model.mjs so one component owns it`);
  return errors;
}

/** Model structure: unique ids, resolvable references. Part of rule 1 (the model is the hand-written truth). */
export function checkModel(model) {
  const errors = [];
  const ids = new Map();
  const claim = (id, kind) => {
    if (!id) { errors.push(`✗ a ${kind} has no id in docs/architecture/model.mjs`); return; }
    if (ids.has(id)) errors.push(`✗ id "${id}" is used by a ${ids.get(id)} and a ${kind}.\n  → ids are unique across people, external systems, containers and components`);
    else ids.set(id, kind);
  };
  for (const p of model.people) claim(p.id, 'person');
  for (const x of model.externals) claim(x.id, 'external system');
  for (const c of model.containers) claim(c.id, 'container');
  const containerIds = new Set(model.containers.map((c) => c.id));
  const keys = new Set();
  for (const c of model.components) {
    const key = componentKey(c);
    if (keys.has(key)) errors.push(`✗ component "${key}" is declared twice.`);
    keys.add(key);
    ids.set(key, 'component');
    if (!containerIds.has(c.container)) errors.push(`✗ component "${c.id}" names the unknown container "${c.container}".\n  → use one of: ${[...containerIds].join(', ')}`);
    if (!c.description) errors.push(`✗ component "${c.id}" has no one-line description.`);
  }
  for (const [container, order] of Object.entries(model.precedence || {})) {
    if (!containerIds.has(container)) errors.push(`✗ the precedence list names the unknown container "${container}".`);
    const own = new Set(model.components.filter((c) => c.container === container).map((c) => c.id));
    for (const id of order) if (!own.has(id)) errors.push(`✗ the precedence list of "${container}" names "${id}", which is not one of its components.`);
    if (new Set(order).size !== order.length) errors.push(`✗ the precedence list of "${container}" names a component twice.`);
  }
  for (const [scope, list] of [['context', model.relations.context], ['containers', model.relations.containers]]) {
    for (const [from, to] of list) for (const end of [from, to]) if (!ids.has(end) && end !== 'system') errors.push(`✗ a ${scope} relation names the unknown id "${end}".\n  → declare it in docs/architecture/model.mjs or fix the spelling`);
  }
  return errors;
}

/** The layer labels of `specs/TEMPLATE.md` §4: `pages/` there names a layer, not a folder. */
const LAYER_LABELS = new Set(['pages', 'components', 'hooks', 'services', 'utils', 'constants', 'styles', 'routes', 'controllers', 'models', 'middleware', 'tasks']);

/**
 * Deploy and runtime paths of the production host (`~/guestflow/…`, the PM2 and Prometheus configuration): they exist on a
 * server, never in this tree.
 */
const DEPLOY_RUNTIME = /^(?:~\/guestflow\/|\/home\/[\w.-]+\/(?:guestflow\/)?)(?:current|releases|data|uploads|logs|backups|sites)(?:\/|$)|^(?:current|releases|data|uploads|logs|backups|sites|plugins-dist)\/?$|^(?:ecosystem\.config\.js|prometheus\.yml|manifest\.txt|seed\.json|rules\/adn-rules\.yml)$/;

/** The Sowel repository's folders, by explicit prefix (the private `solio-site` theme is covered by `NOT_TRACKED`). */
const EXTERNAL_PREFIX = /^sowel-(?:core|plugin-[\w-]+|recipe-[\w-]+)\//;

const MEMBER = /^((?:[\w.@-]+\/)*[\w-]+)\.[A-Za-z_]\w*$/;
const MEMBER_FILE_EXT = ['js', 'jsx', 'mjs'];

/** `utils/occupancy.validateAvailability`: a function of a module, so only when `<prefix>.js` (`.jsx`, `.mjs`) is a tracked file or has a layer-relative candidate. */
function isMember(clean, tree) {
  const m = clean.match(MEMBER);
  if (!m || new RegExp(`\\.${CODE_EXT}$`).test(clean)) return false;
  return MEMBER_FILE_EXT.some((e) => tree.fileSet.has(`${m[1]}.${e}`) || (!isAnchored(clean) && candidatePaths(`${m[1]}.${e}`, tree).size > 0));
}

/** Why a token is not an abbreviated repository path, or '' when it is one. */
export function exemption(token, tree) {
  const clean = token.replace(/^\.\//, '');
  if (/^(?:\.\w+)+$/.test(clean)) return 'extension';
  if (clean.startsWith('@')) return 'package';
  if (DEPLOY_RUNTIME.test(clean) || EXTERNAL_PREFIX.test(clean)) return 'external';
  if (!clean.includes('/') && tree.fileSet.has(clean)) return 'root-file';
  if (LAYER_LABELS.has(clean.replace(/\/$/, '')) && !clean.slice(0, -1).includes('/')) return 'layer-label';
  if (isMember(clean, tree)) return 'member';
  return '';
}

/**
 * Every root-anchored spelling an abbreviated token could stand for: the token under each layer folder specs abbreviate
 * (`routes/x.js` → `server/src/routes/x.js`, `control-plane/server/src/routes/x.js`…), and a bare name or tail wherever a
 * tracked file or folder ends with it. A bare glob (`*.test.js`) is read over base names.
 */
export function candidatePaths(token, tree) {
  const clean = token.replace(/^\.\//, '');
  const tail = clean.replace(/\/+$/, '');
  const isGlob = /[*?{]/.test(clean);
  const found = new Set();
  if (isGlob && !clean.includes('/')) {
    const re = globToRegExp(clean);
    for (const f of tree.all) if (re.test(f.slice(f.lastIndexOf('/') + 1))) found.add(f);
    return found;
  }
  for (const base of RELATIVE_BASES) {
    if (!base) continue;
    const candidate = base + tail;
    if (isGlob) { const re = globToRegExp(candidate); if (tree.all.some((f) => re.test(f))) found.add(candidate + (clean.endsWith('/') ? '/' : '')); continue; }
    if (tree.fileSet.has(candidate) || tree.dirs.has(candidate)) found.add(clean.endsWith('/') ? `${candidate}/` : candidate);
  }
  if (found.size === 0 && !isGlob) {
    for (const f of tree.byBase.get(tail) || []) found.add(f);
    if (tail.includes('/')) for (const f of tree.all) if (f.endsWith(`/${tail}`)) found.add(f);
  }
  return found;
}

/** The root-anchored spelling of an abbreviated token when exactly one exists, else ''. */
export function suggestAnchored(token, tree) {
  const found = candidatePaths(token, tree);
  return found.size === 1 ? [...found][0] : '';
}

/**
 * Rule 4 — every path §4 of a spec cites (and every `Code:` path of its `INDEX.md` line) must match a tracked file or
 * directory, and be written from the repository root (`server/src/…`). In an `Approved` or `Implemented` spec a dead path
 * and an abbreviated path (`routes/x.js`, a bare `x.js`) both fail; any other status only warns. Exemptions are listed
 * in `exemption` and in the rule's text.
 * @returns {{errors:string[], warnings:string[], dead:Array<{spec:string,status:string,token:string,blocking:boolean}>}}
 */
export function checkSpecs(specs, tree, indexCited = {}) {
  const errors = [];
  const warnings = [];
  const dead = [];
  const statusOf = new Map(specs.map((s) => [s.id, s]));
  const judge = (spec, where, c) => {
    if (c.gone || NOT_TRACKED.test(c.token)) return;
    if (indexCited[c.token.replace(/^specs\/|\.md$/g, '')]?.movedTo) return; // it lives in a plugin's repository
    const strict = BLOCKING_STATUSES.has(spec.status);
    const anchored = isAnchored(c.token);
    if (anchored) {
      const found = resolveExact(c.token, tree).length > 0;
      if (c.planned) {
        if (!found) return;
        dead.push({ spec: spec.id, status: spec.status, token: c.token, blocking: strict });
        const msg = `cites \`${c.token}\` in ${where} as (planned), but the file exists — created: drop the (planned) marker`;
        if (strict) errors.push(`✗ ${spec.path} (${spec.status}) ${msg}`);
        else warnings.push(`! ${spec.path} (${spec.status || 'no status'}) ${msg}`);
        return;
      }
      if (found || isMember(c.token, tree)) return;
      dead.push({ spec: spec.id, status: spec.status, token: c.token, blocking: strict });
      if (strict) errors.push(`✗ ${spec.path} (${spec.status}) cites \`${c.token}\` in ${where}, which matches no file and no directory.\n  → write the current path in ${where} of the spec, in the same PR`);
      else warnings.push(`! ${spec.path} (${spec.status || 'no status'}) cites \`${c.token}\`, not found`);
      return;
    }
    if (exemption(c.token, tree)) return;
    const hits = [...candidatePaths(c.token, tree)];
    const bareGlob = !c.token.includes('/') && /[*?{]/.test(c.token);
    if (bareGlob && hits.length) return;
    if (bareGlob && !strict) return;
    const suggestion = suggestAnchored(c.token, tree);
    dead.push({ spec: spec.id, status: spec.status, token: c.token, blocking: strict });
    let fix;
    if (suggestion) fix = `write it from the root: \`${suggestion}\``;
    else if (hits.length) fix = `it could be ${hits.length} paths (${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', …' : ''}); write the one you mean from the root`;
    else fix = 'it matches no file; write the current path from the root, or strike it through if the file is gone';
    if (strict) errors.push(`✗ ${spec.path} (${spec.status}) cites \`${c.token}\` in ${where}, an abbreviated path.\n  → ${fix}`);
    else warnings.push(`! ${spec.path} (${spec.status || 'no status'}) cites \`${c.token}\`, an abbreviated path (${fix})`);
  };
  for (const s of specs) for (const c of s.cited) judge(s, '§4', c);
  for (const [id, list] of Object.entries(indexCited)) {
    const domain = id.split('/')[0];
    const s = statusOf.get(id) || (list.movedTo && { id, status: list.status });
    if (!s) { errors.push(`✗ specs/${domain}/INDEX.md: the \`Code:\` line of \`${id.slice(domain.length + 1)}\` matches no spec (${id}).\n  → fix the id of the line, or add the spec file ${domain}/${id.slice(domain.length + 1)}.md`); continue; }
    for (const c of list) judge({ ...s, path: `specs/${domain}/INDEX.md (${id})` }, 'its `Code:` line', c);
  }
  return { errors, warnings, dead };
}

/**
 * Rule 5 — participants are known ids or existing files; a called function is declared in the target file and, when the
 * caller is a file, referenced (called or imported) by the caller file or defined in it. Declared-but-not-exported counts
 * (factory methods are never exported by name).
 */
export function checkSequences(model, analysis, tree) {
  const errors = [];
  const known = new Set([...model.people, ...model.externals, ...model.containers].map((x) => x.id).concat(model.components.map(componentKey)));
  const resolve = (ref) => {
    if (known.has(ref)) return { kind: 'model', id: ref };
    if (tree.fileSet.has(ref)) return { kind: 'file', path: ref };
    return null;
  };
  for (const seq of model.sequences) {
    const where = `sequence "${seq.id}"`;
    for (const p of seq.participants) if (!resolve(p)) errors.push(`✗ ${where}: participant "${p}" is neither a model id nor a file.\n  → use an id declared in docs/architecture/model.mjs or an existing repository path`);
    const inSeq = new Set(seq.participants);
    seq.steps.forEach((st, i) => {
      const at = `${where}, message ${i + 1} ("${st.text}")`;
      for (const end of [st.from, st.to]) if (!inSeq.has(end)) errors.push(`✗ ${at}: "${end}" is not one of the sequence's participants.`);
      if (!st.fn) return;
      const file = st.file || (tree.fileSet.has(st.to) ? st.to : null);
      if (!file) { errors.push(`✗ ${at} names the function ${st.fn}() but no file.\n  → add \`file: '<path>'\` to the message`); return; }
      if (!tree.fileSet.has(file)) { errors.push(`✗ ${at}: ${file} does not exist.\n  → point the message at the file that holds ${st.fn}() today`); return; }
      const a = analysis.files[file];
      if (!a) { errors.push(`✗ ${at}: ${file} is not an analysed source file, so ${st.fn}() cannot be verified.`); return; }
      if (!a.exports.includes(st.fn) && !a.functions.includes(st.fn)) errors.push(`✗ ${at}: ${file} no longer exports or declares ${st.fn}().\n  → update the message to the function that does the work now`);
      if (!st.http && resolve(st.from)?.kind === 'file' && st.from !== file) {
        const caller = analysis.files[st.from];
        if (!caller) errors.push(`✗ ${at}: ${st.from} is not an analysed source file, so its call to ${st.fn}() cannot be verified.`);
        else if (!(caller.refs || []).includes(st.fn) && !caller.functions.includes(st.fn)) errors.push(`✗ ${at}: ${st.from} never calls or imports ${st.fn}().\n  → name the file that really calls it, or the function ${st.from} calls`);
      }
    });
  }
  return errors;
}

/* ------------------------------------------------------------------ boundaries (specs/tech/architecture-boundaries.md) */

/** Rule 9: a non-test source file may not exceed this many lines. */
export const MAX_LINES = 1500;

const isServerSource = (f) => f.startsWith('server/src/') && !f.includes('/apps/');
const isMigrationFile = (f, key) => f === 'server/src/database.js' || /^server\/src\/(?:db|migrations)\//.test(f) || /^server\/src\/plugins\/[^/]+\/migrations\.js$/.test(f) || key === 'api/persistence';

/** Strongly connected components of size > 1 of the import graph (Tarjan); returns the files of every one of them. */
export function importCycles(edges) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const cyclic = new Set();
  let counter = 0;
  const visit = (v) => {
    index.set(v, counter); low.set(v, counter); counter += 1;
    stack.push(v); onStack.add(v);
    for (const w of edges.get(v) || []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const scc = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== v);
      if (scc.length > 1) scc.forEach((x) => cyclic.add(x));
    }
  };
  for (const v of edges.keys()) if (!index.has(v)) visit(v);
  return [...cyclic].sort();
}

/**
 * Every boundary violation of the code as it stands (rules 2, 4, 5, 6, 9, 10), keyed stably:
 * `import:<component>-><component>` (value: number of file imports), `cycle:<file>`, `write:<file>:<table>`,
 * `sql:<file>` (value: number of SQL calls), `size:<file>` (value: line count).
 * @returns {Map<string, {value:number, hint:string}>}
 */
export function boundaryViolations({ model, analysis, mapping }) {
  const out = new Map();
  const add = (key, value, hint) => out.set(key, { value, hint });
  const owner = mapping.owner;
  const files = Object.keys(analysis.files);

  const rankOf = new Map();
  for (const [group, ranks] of Object.entries(model.layers || {})) {
    ranks.forEach((r, rank) => r.ids.forEach((id) => rankOf.set(id, { group, rank, roots: Boolean(r.roots), peers: r.peers !== false })));
  }
  const imports = new Map();
  for (const f of files) {
    const from = rankOf.get(owner.get(f));
    if (!from || from.roots) continue;
    for (const t of analysis.files[f].resolved || []) {
      const toKey = owner.get(t);
      const to = rankOf.get(toKey);
      if (!to || to.group !== from.group || toKey === owner.get(f)) continue;
      if (to.rank > from.rank || (to.rank === from.rank && !from.peers)) {
        const key = `import:${owner.get(f)}->${toKey}`;
        imports.set(key, (imports.get(key) || 0) + 1);
      }
    }
  }
  for (const [key, n] of imports) add(key, n, 'a file imports a component above its own rank (or a peer page group); move the shared piece down, or go through a port (rules 2, 3, 10)');

  const edges = new Map();
  for (const f of files.filter(isServerSource)) edges.set(f, (analysis.files[f].resolved || []).filter(isServerSource));
  for (const f of importCycles(edges)) add(`cycle:${f}`, 1, 'the file is part of an import cycle; break it with a port or move the shared piece down (rules 3, 4)');

  for (const f of files.filter((x) => x.startsWith('server/'))) {
    const a = analysis.files[f];
    const component = owner.get(f);
    const exempt = isMigrationFile(f, component);
    if (!exempt) {
      for (const t of a.tables?.write || []) {
        const tableOwner = (model.tableOwners || {})[t];
        if (tableOwner && tableOwner !== component) add(`write:${f}:${t}`, 1, `writes ${t}, owned by ${tableOwner}; call that component's model (rule 5)`);
      }
      if (a.sql > 0 && !/^server\/src\/(domains\/[^/]+\/models|db)\//.test(f) && !f.startsWith('server/src/plugins/')) add(`sql:${f}`, a.sql, 'SQL outside a domain\'s models/ folder, db/ and migrations/; move the query into the owner\'s model (rule 6)');
    }
  }

  for (const f of files.filter((x) => /^(?:server|client|integrations|control-plane)\//.test(x))) {
    const lines = analysis.files[f].lines;
    if (lines > MAX_LINES) add(`size:${f}`, lines, `${lines} lines, over the ${MAX_LINES}-line cap; split it by concern (rule 9)`);
  }
  return out;
}

/* ------------------------------------------------------------------ read views (specs/tech/owner-read-views.md rules 11, 14) */

const READER_SCOPE = /^server\/src\/(?:domains\/[^/]+\/models\/|plugins\/(?!(?:.*\/)?apps\/))/;
const READ_VIEW_EXEMPT = /^server\/src\/(?:db|migrations)\//;

/**
 * Rule 11 — what a file may read of another owner's data. Applies to every owner of `tableOwners`, so a new owner is held to it
 * from its first table; never goes through the ratchet. Messages: `read:<file>:<table>` a foreign table named in a domain's
 * `models/` or in plugin code (tests excepted), `upread:<file>:<view>` a view read at or below its owner, a published view
 * that is not `SELECT <columns> FROM <one owned table>`, a `read_` name no read-views file publishes.
 * @returns {string[]}
 */
export function checkReadViews({ model, analysis, mapping }) {
  const errors = [];
  const owners = model.tableOwners || {};
  const enforced = new Set(Object.values(owners));
  const owner = mapping.owner;
  const rankOf = new Map();
  (model.layers?.server || []).forEach((r, rank) => r.ids.forEach((id) => rankOf.set(id, r.roots ? Infinity : rank)));
  const published = new Map();
  for (const [f, a] of Object.entries(analysis.files)) {
    for (const v of a.views?.published || []) {
      if (published.has(v.name)) errors.push(`✗ ${f}\n  the view ${v.name} is also published by ${published.get(v.name).file}.\n  → a view name has one publisher: the owner of the table`);
      else published.set(v.name, { ...v, file: f, owner: owner.get(f) });
    }
  }

  for (const v of published.values()) {
    const problems = [];
    if (v.problem) problems.push(v.problem);
    if (v.table && v.name !== `read_${v.table}`) problems.push(`is named ${v.name}, expected read_${v.table}`);
    if (v.table && owners[v.table] !== v.owner) problems.push(`projects ${v.table}, which ${owners[v.table] || 'nobody'} owns, not ${v.owner}`);
    for (const p of problems) errors.push(`✗ ${v.file}\n  the view ${v.name} ${p}.\n  → a read view is \`SELECT <explicit columns> FROM <one table the owner holds>\`, named read_<table> (rule 2)`);
  }

  for (const [f, a] of Object.entries(analysis.files)) {
    if (!f.startsWith('server/') || READ_VIEW_EXEMPT.test(f)) continue;
    const component = owner.get(f);
    for (const name of a.views?.read || []) {
      const pub = published.get(name);
      if (!pub) { errors.push(`✗ upread:${f}:${name}\n  reads ${name}, which no readViews.js publishes.\n  → publish it in the owner's models/readViews.js, or read a published view`); continue; }
      if (enforced.has(pub.owner) && rankOf.has(component) && rankOf.get(component) <= rankOf.get(pub.owner)) {
        errors.push(`✗ upread:${f}:${name}\n  reads ${name} from ${component}, at or below its owner ${pub.owner}.\n  → a lower domain does not read the owner above it: move the query into the owner behind a port (rule 6)`);
      }
    }
    if (!READER_SCOPE.test(f)) continue;
    for (const t of a.tables?.read || []) {
      const tableOwner = owners[t];
      if (tableOwner && enforced.has(tableOwner) && tableOwner !== component) {
        errors.push(`✗ read:${f}:${t}\n  reads ${t}, owned by ${tableOwner}.\n  → read the view that owner publishes (read_${t}, in its readViews.js), never the table (rules 5, 14)`);
      }
    }
  }
  return errors;
}

/** The ratchet (rule 12): nothing new, nothing grown, nothing stale. */
export function checkBaseline(violations, baseline = {}) {
  const errors = [];
  for (const [key, { value, hint }] of violations) {
    const frozen = baseline[key];
    if (frozen === undefined) errors.push(`✗ ${key}\n  is a new boundary violation: ${hint}.\n  → fix the code; never add an entry to docs/architecture/baseline.json to make a check pass`);
    else if (value > frozen) errors.push(`✗ ${key}\n  grew from ${frozen} to ${value}: ${hint}.\n  → fix the code; a baseline entry only shrinks`);
  }
  for (const key of Object.keys(baseline)) {
    if (!violations.has(key)) errors.push(`✗ ${key}\n  is in docs/architecture/baseline.json but no longer happens.\n  → remove it from the baseline (npm run docs:baseline)`);
  }
  return errors;
}

/**
 * The baseline `docs:baseline` would write. Without `allowNew` it only removes stale entries and lowers counts; whatever
 * would be added or raised is returned in `refused` and nothing should be written.
 * @returns {{entries: Record<string, number>, refused: string[]}}
 */
export function nextBaseline(current, violations, { allowNew = false } = {}) {
  const entries = {};
  const refused = [];
  for (const [key, { value }] of [...violations].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    if (allowNew) { entries[key] = value; continue; }
    if (current[key] === undefined || value > current[key]) refused.push(key);
    else entries[key] = value;
  }
  return { entries, refused };
}

/** Layers and table owners name real components, and every core table has exactly one owner. */
export function checkBoundaryModel(model, analysis) {
  const errors = [];
  const keys = new Set(model.components.map(componentKey));
  const seen = new Set();
  for (const [group, ranks] of Object.entries(model.layers || {})) {
    for (const r of ranks) for (const id of r.ids) {
      if (!keys.has(id)) errors.push(`✗ layers.${group} names "${id}", which is not a component.\n  → use <container>/<id> as declared in docs/architecture/model.mjs`);
      if (seen.has(id)) errors.push(`✗ layers names "${id}" twice.`);
      seen.add(id);
    }
  }
  const owners = model.tableOwners || {};
  for (const [t, o] of Object.entries(owners)) if (!keys.has(o)) errors.push(`✗ tableOwners: "${t}" is owned by "${o}", which is not a component.`);
  const core = (analysis.tables || []).filter((t) => t.scope === 'core' && t.definedIn === 'server/src/schema.sql').map((t) => t.name);
  if (model.tableOwners) {
    for (const t of core) if (!owners[t]) errors.push(`✗ table "${t}" of server/src/schema.sql has no owner.\n  → add it to \`tableOwners\` in docs/architecture/model.mjs`);
    for (const t of Object.keys(owners)) if (core.length && !core.includes(t)) errors.push(`✗ tableOwners names "${t}", which is not a table of server/src/schema.sql.`);
  }
  return errors;
}

/**
 * architecture-boundaries rule 17 — the files a branch adds to the shared UI kit. `components/` is flat and a component whose name matches no page group's
 * glob is kit by default, so any page group may import it; the notice lists them so the author names it with its group's prefix, or accepts it as shared.
 * A notice, never a failure. `added` = repo paths the branch adds.
 */
export function kitAdditions({ added, mapping, kitId = 'management/ui-kit' }) {
  return added.filter((f) => f.startsWith('client/src/') && !/(^|\/)__tests__\//.test(f) && mapping.owner.get(f) === kitId).sort();
}

/**
 * Every check at once.
 * @returns {{errors:string[], warnings:string[], mapping:ReturnType<typeof mapFiles>, specCheck:ReturnType<typeof checkSpecs>, violations:ReturnType<typeof boundaryViolations>}}
 */
export function runChecks({ model, files, analysis, specs, tree, indexCited = {}, baseline = {} }) {
  const mapping = mapFiles(files, model.components, model.precedence);
  const specCheck = checkSpecs(specs, tree, indexCited);
  const violations = boundaryViolations({ model, analysis, mapping });
  const errors = [...checkModel(model), ...checkBoundaryModel(model, analysis), ...checkMapping(mapping), ...checkReadViews({ model, analysis, mapping }), ...specCheck.errors, ...checkSequences(model, analysis, tree), ...checkBaseline(violations, baseline)];
  return { errors, warnings: specCheck.warnings, mapping, specCheck, violations };
}
