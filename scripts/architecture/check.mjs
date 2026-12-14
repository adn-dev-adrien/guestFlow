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

/**
 * Every check at once.
 * @returns {{errors:string[], warnings:string[], mapping:ReturnType<typeof mapFiles>, specCheck:ReturnType<typeof checkSpecs>}}
 */
export function runChecks({ model, files, analysis, specs, tree }) {
  const mapping = mapFiles(files, model.components, model.precedence);
  const specCheck = checkSpecs(specs, tree);
  const errors = [...checkModel(model), ...checkMapping(mapping), ...specCheck.errors, ...checkSequences(model, analysis, tree)];
  return { errors, warnings: specCheck.warnings, mapping, specCheck };
}
