/**
 * The blocking part of `npm run docs:check` (specs/tech/architecture-docs-site.md rules 2–5).
 * Pure functions: they take the model, the analysis and the specs, and return actionable messages.
 */
import { globToRegExp, resolveCited, resolveExact } from './specs.mjs';

/** Statuses for which a dead §4 path blocks (rule 4); every other status only warns. */
export const BLOCKING_STATUSES = new Set(['Approved', 'Implemented']);

/**
 * Cited tokens that never name a tracked file: runtime output, build output, folders outside the repository, and
 * `changelog.d/` fragments (the release folds and deletes them, so a spec that cites one is dead at the next release).
 * A segment is exempt only when it is the whole name (`build/`, not `build.mjs`).
 */
const NOT_TRACKED = /^changelog\.d\/|(?:^|\/)(?:solio-site|node_modules|dist|build|\.build|\.auth|test-results|playwright-report)(?:\/|$)|(?:^|\/)\.last-run\.json$/;

/** The first segments that anchor a token to the repository root: those paths are unambiguous, so a dead one is a fact. */
const ANCHORS = new Set(['server', 'client', 'scripts', 'specs', 'docs', 'e2e', 'integrations', 'control-plane', 'deploy', 'changelog.d', '.github', '.claude']);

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

/**
 * Rule 4 — paths §4 of a spec cites that match no tracked file and no directory.
 * Only paths written from the repository root block: `routes/x.js` or a bare `x.js` abbreviates a layer and cannot be
 * resolved without guessing, so a dead one of those is a warning (the site shows it on the spec page).
 * @returns {{errors:string[], warnings:string[], dead:Array<{spec:string,status:string,token:string,blocking:boolean}>}}
 */
export function checkSpecs(specs, tree) {
  const errors = [];
  const warnings = [];
  const dead = [];
  for (const s of specs) {
    for (const c of s.cited) {
      if (c.gone || NOT_TRACKED.test(c.token)) continue;
      const anchored = isAnchored(c.token);
      if ((anchored ? resolveExact(c.token, tree) : resolveCited(c.token, tree)).length) continue;
      const blocking = BLOCKING_STATUSES.has(s.status) && anchored;
      dead.push({ spec: s.id, status: s.status, token: c.token, blocking });
      if (blocking) errors.push(`✗ ${s.path} (${s.status}) cites \`${c.token}\` in §4, which matches no file and no directory.\n  → write the current path in §4 of the spec, in the same PR`);
      else if (anchored || BLOCKING_STATUSES.has(s.status)) warnings.push(`! ${s.path} (${s.status || 'no status'}) cites \`${c.token}\`, not found`);
    }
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
      if (a.sql > 0 && !/\/models\//.test(f) && !f.startsWith('server/src/plugins/')) add(`sql:${f}`, a.sql, 'SQL outside a models/ folder, db/ and migrations/; move the query into the owner\'s model (rule 6)');
    }
  }

  for (const f of files.filter((x) => x.startsWith('server/') || x.startsWith('client/'))) {
    const lines = analysis.files[f].lines;
    if (lines > MAX_LINES) add(`size:${f}`, lines, `${lines} lines, over the ${MAX_LINES}-line cap; split it by concern (rule 9)`);
  }
  return out;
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
 * Every check at once.
 * @returns {{errors:string[], warnings:string[], mapping:ReturnType<typeof mapFiles>, specCheck:ReturnType<typeof checkSpecs>, violations:ReturnType<typeof boundaryViolations>}}
 */
export function runChecks({ model, files, analysis, specs, tree, baseline = {} }) {
  const mapping = mapFiles(files, model.components, model.precedence);
  const specCheck = checkSpecs(specs, tree);
  const violations = boundaryViolations({ model, analysis, mapping });
  const errors = [...checkModel(model), ...checkBoundaryModel(model, analysis), ...checkMapping(mapping), ...specCheck.errors, ...checkSequences(model, analysis, tree), ...checkBaseline(violations, baseline)];
  return { errors, warnings: specCheck.warnings, mapping, specCheck, violations };
}
