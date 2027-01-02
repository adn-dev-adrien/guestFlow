#!/usr/bin/env node
/**
 * « Une règle de spec sans test est une règle non livrée » — specs/tech/spec-rule-coverage.md
 *
 * Répond à la question que personne ne pouvait poser : quelles règles n'ont aucun test ?
 *
 * Le 2026-09-01, trois règles écrites en v2.9.0 n'avaient jamais été construites, et les 5 000 tests
 * du dépôt étaient verts pendant ce temps. Elles ont été trouvées à l'œil. Le lien règle → test
 * existait pourtant déjà — 584 citations « rule N » dans les commentaires — mais en texte libre,
 * donc invisible à toute machine. Ce script lit CETTE convention-là : rien de nouveau à écrire, les
 * citations en place deviennent de la couverture.
 *
 * Usage :
 *   node scripts/check-spec-coverage.mjs                    # rapport global
 *   node scripts/check-spec-coverage.mjs --spec <nom>       # détail d'une spec
 *   node scripts/check-spec-coverage.mjs --changed --base <ref>   # la barrière (CI sur les PR)
 *
 * Le kit du cœur appelle `cloneGate` dans le dépôt d'un plugin (specs/plugins/plugin-specs-in-their-repositories.md rule 12).
 *
 * La logique est pure et exportée ; la CLI ne fait que des entrées-sorties.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RULE_ID, SPEC_MENTION, expandGroup, parseCitations } from './spec-rule-citations.mjs';
import { readMovedSpecs } from './lib/movedSpecs.mjs';
import { changedLockIds, laidFiles } from './lib/pluginLockFiles.mjs';

export { parseCitations };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Règle 20 — `specs/` range les specs par domaine (`specs/<domain>/<name>.md`) ; ces fichiers-là n'en
// sont pas : le gabarit, la méthode, la feuille de route et les index de dossier.
const NOT_A_SPEC = /^(TEMPLATE|README|ROADMAP|INDEX)\b/;

/**
 * Règle 20 — toutes les specs de `specs/`, sous-dossiers compris : `[fileName, markdown, relPath]`.
 * `fileName` (le nom seul) reste l'identité d'une spec ; `relPath` est son chemin réel.
 */
export function readSpecEntries(dir = path.join(ROOT, 'specs')) {
  return listFiles(dir, (f) => f.endsWith('.md'))
    .map((f) => [path.basename(f), fs.readFileSync(f, 'utf8'), path.relative(path.dirname(dir), f).split(path.sep).join('/')])
    .filter(([f]) => !NOT_A_SPEC.test(f))
    .sort((a, b) => a[2].localeCompare(b[2]));
}

/** Règle 20 — un nom porté par deux fichiers de `specs/` : une citation ne saurait pas lequel elle prouve. */
export function duplicateSpecNames(entries) {
  const byName = new Map();
  for (const [f, , rel] of entries) {
    const name = f.replace(/\.md$/, '').toLowerCase();
    byName.set(name, [...(byName.get(name) || []), rel]);
  }
  return [...byName].filter(([, paths]) => paths.length > 1).map(([name, paths]) => ({ name, paths }));
}

/**
 * specs/plugins/plugin-specs-in-their-repositories.md rule 5 — une spec coupée dit dans son en-tête quelles règles vivent
 * dans l'autre dépôt : `| **Split with** | `guestflow-plugin-<id>`: rules 3, 7-12 |` (`guestFlow` dans la moitié du plugin).
 *
 * @returns {Set<string>|null} les règles tenues par l'AUTRE moitié ; null sans cette ligne
 */
export function splitRules(markdown) {
  const row = String(markdown || '').match(/^\|\s*\*\*Split with\*\*\s*\|\s*`(?:guestFlow|guestflow-(?:plugin-[a-z0-9-]+|wordpress))`\s*:\s*rules?\s+([^|]+?)\s*\|/m);
  return row ? new Set(expandGroup(row[1], Infinity)) : null;
}

/** Rule 5 — les règles écrites ici que l'en-tête donne à l'autre moitié : un numéro vit d'un seul côté. */
export function rulesInBothHalves(entries) {
  return entries
    .map(([f, markdown]) => ({ spec: f.replace(/\.md$/, ''), rules: parseSpecRules(markdown).map((r) => r.id).filter((id) => splitRules(markdown)?.has(id)) }))
    .filter(({ rules }) => rules.length);
}

/** Rule 9 — les specs d'ici dont l'index donne le nom à un autre dépôt, sans que leur en-tête déclare la coupe. */
export function unsplitMovedSpecs(entries, moved) {
  return entries
    .map(([f, markdown, rel]) => ({ spec: f.replace(/\.md$/, ''), markdown, path: rel }))
    .filter(({ spec, markdown }) => moved.has(spec.toLowerCase()) && !splitRules(markdown))
    .map(({ spec, path: rel }) => ({ spec, path: rel, repo: moved.get(spec.toLowerCase()).repo }));
}

/**
 * Règle 21 — les mentions `specs/….md` d'un fichier qui ne désignent aucun fichier réel : chemin d'avant
 * un rangement, ou spec supprimée. Le nom suffit à la couverture, mais un chemin faux égare le lecteur.
 *
 * Les maquettes `.html` pliées dans une spec n'existent plus : une mention `specs/….html` est périmée (R1-R29).
 *
 * @param {Set<string>} realPaths  chemins `specs/...md` existants
 * @returns {string[]} les chemins cités qui n'existent pas
 */
export function staleSpecPaths(source, realPaths) {
  const out = [];
  for (const m of String(source || '').matchAll(/(?<![\w./-])specs\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(?:md|html)/gi)) {
    if (!realPaths.has(m[0]) && !out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

/**
 * Règle 22 — les liens relatifs `](cible)` d'un fichier Markdown qui ne désignent ni fichier ni dossier.
 *
 * @param {string} text
 * @param {string} fileRel  chemin du fichier depuis la racine du dépôt
 * @param {(rel: string) => boolean} has  vrai si ce chemin (fichier ou dossier) existe
 * @returns {string[]} les cibles cassées, sans doublon, telles qu'écrites
 */
export function brokenRelativeLinks(text, fileRel, has) {
  const dir = path.posix.dirname(fileRel);
  const out = [];
  for (const m of String(text || '').matchAll(/\]\(((?!https?:|mailto:|#|\/)[^)\s]+)\)/g)) {
    const bare = m[1].replace(/[#?].*$/, '');
    if (bare && !has(path.posix.normalize(path.posix.join(dir, bare))) && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/**
 * Règle 22 — les liens relatifs d'un Markdown qui désignent un fichier supprimé ou renommé par la PR (`gone`) et qui ne
 * désignent plus rien : le lien d'une spec que la PR ne touche pas est cassé par le code qu'elle retire.
 *
 * @param {string} text
 * @param {string} fileRel  chemin du fichier depuis la racine du dépôt
 * @param {Set<string>} gone  chemins supprimés ou renommés (l'ancien nom)
 * @param {(rel: string) => boolean} has  vrai si ce chemin existe maintenant
 * @returns {string[]} les cibles, telles qu'écrites
 */
export function linksToGoneFiles(text, fileRel, gone, has) {
  return brokenRelativeLinks(text, fileRel, (rel) => !(gone.has(rel) && !has(rel)));
}

/** Règle 22 — une spec ajoutée ou modifiée porte sa ligne « - `<nom>` » dans l'INDEX.md de son dossier. */
export function missingIndexLine(specRel, indexText) {
  const name = path.posix.basename(specRel, '.md');
  return !new RegExp(`^- \`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\``, 'm').test(String(indexText || ''));
}

/** Règle 22 — dans `specs/`, seul le Markdown est versionné ; une maquette HTML va dans `docs/specs/`. */
export const notMarkdownUnderSpecs = (files) => files.filter((f) => /^specs\//.test(f) && !/\.md$/.test(f));

let SPEC_PATHS = new Map();
const shown = (name) => SPEC_PATHS.get(name) || `specs/${name}.md`;

// ── Lecture des specs ────────────────────────────────────────────────────────

const RULE_LINE = new RegExp(String.raw`^(${RULE_ID})\.\s`, 'i');
// Une règle déclarée non testable le dit DANS la spec, sous elle. Jamais en silence (règle 5).
const EXEMPT_LINE = /^\s*>?\s*\*\*Sans test\*\*\s*[—-]?\s*(.*)$/i;
// Règle 18 — une règle d'une spec « In progress » que la PR courante ne livre pas encore le dit DANS la spec,
// sous elle : `> **Pending** — PR B`. Ni preuve ni exemption définitive : un report daté.
const PENDING_LINE = /^\s*>?\s*\*\*Pending\*\*\s*[—-]?\s*(.*)$/i;

/**
 * Les règles de la section « Functional rules » d'une spec, et elles seules : les listes numérotées
 * de l'architecture, du plan de test ou des questions ouvertes ne sont pas des règles (règle 2).
 *
 * @returns {Array<{id: string, exempt: boolean, reason: string, pending: boolean, pendingReason: string, pendingReasons: string[]}>}
 */
export function parseSpecRules(markdown) {
  const rules = [];
  let current = null;
  for (const line of functionalRuleLines(markdown)) {
    const m = line.match(RULE_LINE);
    if (m) {
      current = { id: m[1].toLowerCase(), exempt: false, reason: '', pending: false, pendingReason: '', pendingReasons: [] };
      rules.push(current);
      continue;
    }
    if (!current) continue;
    const ex = line.match(EXEMPT_LINE);
    if (ex) { current.exempt = true; current.reason = ex[1].trim(); }
    const pe = line.match(PENDING_LINE);
    if (pe) { current.pending = true; current.pendingReason = pe[1].trim(); current.pendingReasons.push(pe[1].trim()); }
  }
  // Un numéro répété ne compte qu'une fois ici ; la barrière le refuse (règle 17).
  const seen = new Set();
  return rules.filter((r) => (seen.has(r.id) ? false : seen.add(r.id)));
}

function functionalRuleLines(markdown) {
  const lines = String(markdown || '').split('\n');
  const start = lines.findIndex((l) => /^##\s+3\./.test(l));
  if (start === -1) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start + 1, end);
}

/**
 * Règle 17 — les numéros portés par plus d'une règle du §3 : un test qui cite ce numéro couvre les deux,
 * et une règle ajoutée sous un numéro déjà pris passerait la barrière sans test.
 *
 * @returns {string[]} les numéros répétés
 */
export function duplicateRuleIds(markdown) {
  const counts = new Map();
  for (const line of functionalRuleLines(markdown)) {
    const m = line.match(RULE_LINE);
    if (m) counts.set(m[1].toLowerCase(), (counts.get(m[1].toLowerCase()) || 0) + 1);
  }
  return [...counts].filter(([, n]) => n > 1).map(([id]) => id);
}

/** `[[fileName, markdown]]` → les specs lues par la couverture qui répètent un numéro. */
export function specsWithDuplicates(entries) {
  return entries
    .filter(([f, markdown]) => f.endsWith('.md') && !NOT_A_SPEC.test(f) && !isSuperseded(markdown))
    .map(([f, markdown]) => ({ spec: f.replace(/\.md$/, ''), rules: duplicateRuleIds(markdown) }))
    .filter((s) => s.rules.length > 0);
}

// ── Couverture ───────────────────────────────────────────────────────────────

/**
 * @param {Map<string, Array>} specRules  nom de spec → règles
 * @param {Array<{spec, rule, file}>} citations
 * @param {Map<string, object>} [moved]  les specs parties dans un autre dépôt : leurs citations sont valides
 * @param {Map<string, Set<string>>} [elsewhere]  spec coupée → règles tenues par l'autre moitié
 */
export function buildCoverage(specRules, citations, { moved = new Map(), elsewhere = new Map() } = {}) {
  const cited = new Map(); // spec → Map(rule → [fichiers])
  for (const c of citations) {
    if (!cited.has(c.spec)) cited.set(c.spec, new Map());
    const byRule = cited.get(c.spec);
    if (!byRule.has(c.rule)) byRule.set(c.rule, []);
    if (c.file && !byRule.get(c.rule).includes(c.file)) byRule.get(c.rule).push(c.file);
  }

  const specs = [];
  for (const [name, rules] of specRules) {
    if (rules.length === 0) continue;
    const byRule = cited.get(name) || new Map();
    // Règle 18 — un Pending l'emporte sur une citation : la règle est annoncée en attente, jamais comptée prouvée.
    const isPending = (r) => r.pending && !r.exempt;
    const missing = rules.filter((r) => !r.exempt && !r.pending && !byRule.has(r.id)).map((r) => r.id);
    specs.push({
      name,
      total: rules.length,
      exempt: rules.filter((r) => r.exempt).length,
      pending: rules.filter(isPending).length,
      covered: rules.filter((r) => r.exempt || (byRule.has(r.id) && !r.pending)).length,
      pendingCited: rules.filter((r) => isPending(r) && byRule.has(r.id)).map((r) => r.id),
      missing,
      files: byRule,
    });
  }

  // Une citation qui ne retombe sur rien : spec renommée, ou numéro périmé après renumérotation.
  // C'est un signal — sans lui, un renommage dégraderait la couverture en silence.
  const orphans = [];
  for (const c of citations) {
    const rules = specRules.get(c.spec);
    if (!rules) { if (!moved.has(c.spec)) orphans.push({ ...c, why: 'spec inconnue' }); continue; }
    if (rules.length > 0 && !rules.some((r) => r.id === c.rule) && !elsewhere.get(c.spec)?.has(c.rule)) {
      orphans.push({ ...c, why: 'règle inexistante' });
    }
  }
  specs.sort((a, b) => b.missing.length - a.missing.length || a.name.localeCompare(b.name));
  return { specs, orphans };
}

// ── La barrière ──────────────────────────────────────────────────────────────

/**
 * Verdict sur un diff : une règle AJOUTÉE doit être citée par un test (règle 8) ; une règle MODIFIÉE
 * avertit sans bloquer (règle 9) — sinon corriger une faute de frappe exigerait de toucher un test,
 * et une barrière qu'on apprend à contourner ne protège rien.
 *
 * @param {Array<{spec, rule, exempt}>} addedRules
 * @param {Array<{spec, rule}>} modifiedRules
 * @param {Set<string>} citedAfter  « spec:règle » cités PARTOUT après le changement (règle 11 : un
 *                                  test déjà écrit qui nomme la règle compte).
 */
export function gateVerdict({ addedRules = [], modifiedRules = [], citedAfter = new Set() } = {}) {
  const failures = addedRules
    .filter((r) => !r.exempt && !r.pending && !citedAfter.has(`${r.spec}:${r.rule}`))
    .map((r) => ({ spec: r.spec, rule: r.rule }));
  const warnings = modifiedRules
    .filter((r) => !citedAfter.has(`${r.spec}:${r.rule}`))
    .map((r) => ({ spec: r.spec, rule: r.rule }));
  return { ok: failures.length === 0, failures, warnings };
}

/**
 * Règle 16 — les citations orphelines que cette PR introduit : celles d'un fichier modifié, absentes
 * de ce même fichier à la base. Une orpheline déjà là reste un signal du rapport, pas un échec.
 *
 * @param {Array<{file, spec, rule, why}>} orphans
 * @param {Set<string>} changedFiles
 * @param {(file: string) => Set<string>} citedAtBase  `spec:rule` cités par le fichier à la base
 */
export function newOrphans(orphans, changedFiles, citedAtBase) {
  return orphans.filter((o) => changedFiles.has(o.file) && !citedAtBase(o.file).has(`${o.spec}:${o.rule}`));
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function listFiles(dir, match, acc = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') listFiles(full, match, acc); continue; }
    if (match(full)) acc.push(full);
  }
  return acc;
}

const isTestFile = (f) => /\.(test|unit\.test|spec)\.[jt]sx?$/.test(f) || /\/tests\/.*\.js$/.test(f);

// Règle 13 : une spec remplacée (« superseded » dans son Status) ne décrit plus le produit ; ses
// règles ne sont plus livrées, donc plus exigées.
export function isSuperseded(markdown) {
  const status = String(markdown || '').match(/^\|\s*\*\*Status\*\*\s*\|([^\n]*)$/m);
  return Boolean(status && /superseded/i.test(status[1]));
}

const statusOf = (markdown) => {
  const status = String(markdown || '').match(/^\|\s*\*\*Status\*\*\s*\|([^\n]*)$/m);
  return status ? status[1] : '';
};

/**
 * Règle 18 — une spec livrée en plusieurs PR porte un Status « In progress … ». Pour le code elle compte
 * comme livrée (il peut la citer) ; ses règles que la PR courante ne livre pas encore peuvent porter
 * `> **Pending** — <PR>`.
 */
export function isInProgress(markdown) {
  return /^\s*in progress\b/i.test(statusOf(markdown));
}

/**
 * Règle 18 — `Pending` n'est permis que tant que la spec est « In progress » (ou pas encore livrée) : une spec
 * `Implemented` qui en garde une ligne a une règle jamais livrée.
 *
 * @param {Array<[string, string]>} entries  `[fileName, markdown]`
 * @returns {Array<{spec: string, rules: string[]}>}
 */
export function specsWithStalePending(entries) {
  return entries
    .filter(([f, markdown]) => f.endsWith('.md') && !NOT_A_SPEC.test(f) && !isSuperseded(markdown))
    .filter(([, markdown]) => !isInProgress(markdown) && !isUndelivered(markdown))
    .map(([f, markdown]) => ({ spec: f.replace(/\.md$/, ''), rules: parseSpecRules(markdown).filter((r) => r.pending).map((r) => r.id) }))
    .filter((s) => s.rules.length > 0);
}

/**
 * Règle 19 — une spec « In progress — PR X » est celle que la PR X livre : une de ses lignes
 * `> **Pending** — PR X` dit que la PR qui la livre laisse son propre travail en attente.
 *
 * @param {Array<[string, string]>} entries  `[fileName, markdown]`
 * @returns {Array<{spec: string, pr: string, rules: string[]}>}
 */
export function specsPendingOnTheirOwnPr(entries) {
  const out = [];
  for (const [f, markdown] of entries) {
    if (!f.endsWith('.md') || NOT_A_SPEC.test(f) || isSuperseded(markdown) || !isInProgress(markdown)) continue;
    const own = statusOf(markdown).match(/^\s*in progress\s*[—–-]+\s*PR\s+([A-Z0-9]+)\b/i);
    if (!own) continue;
    const pr = own[1].toUpperCase();
    const hits = parseSpecRules(markdown).filter((r) => r.pending && r.pendingReasons.some((reason) => new RegExp(`^PR\\s+${pr}\\b`, 'i').test(reason))).map((r) => r.id);
    if (hits.length) out.push({ spec: f.replace(/\.md$/, ''), pr, rules: hits });
  }
  return out;
}

/** `[[fileName, markdown]]` → Map nom → règles, sans les specs remplacées (règle 13). */
export function specsFromMarkdown(entries) {
  const out = new Map();
  for (const [f, markdown] of entries) {
    if (!f.endsWith('.md') || NOT_A_SPEC.test(f) || isSuperseded(markdown)) continue;
    out.set(f.replace(/\.md$/, '').toLowerCase(), parseSpecRules(markdown));
  }
  return out;
}

const movedIn = (root) => readMovedSpecs(path.join(root, 'specs'));
const elsewhereIn = (entries) => new Map(entries.map(([f, markdown]) => [f.replace(/\.md$/, '').toLowerCase(), splitRules(markdown)]).filter(([, rules]) => rules));

function readSpecs(root = ROOT) {
  const entries = readSpecEntries(path.join(root, 'specs'));
  SPEC_PATHS = new Map(entries.map(([f, , rel]) => [f.replace(/\.md$/, '').toLowerCase(), rel]));
  return specsFromMarkdown(entries);
}

// Règle 21 — l'historique (changelog, rapports, résumés datés) garde les chemins de son époque.
const HISTORY = /^(docs\/|changelog\.d\/|CHANGELOG\.md$)/;
// Ce script et ses tests citent des specs fictives (`specs/a.md`) : ce sont des données de test.
const FIXTURES = /(^scripts\/(check-spec-coverage|rewrite-spec-paths)\.mjs$|^specs\/tech\/spec-rule-coverage\.md$|\/spec-rule-coverage[^/]*\.test\.js$|\/rewrite-spec-paths[^/]*\.test\.js$)/;

/** Règle 21 — `[{file, path}]` : chaque chemin `specs/….md` périmé d'un fichier suivi par git, hors historique. */
function trackedStalePaths() {
  const real = new Set([...readSpecEntries().map(([, , rel]) => rel), ...[...movedIn(ROOT).values()].map((m) => m.path)]);
  for (const f of ['README', 'TEMPLATE', 'ROADMAP']) real.add(`specs/${f}.md`);
  for (const f of listFiles(path.join(ROOT, 'specs'), (x) => /\/INDEX\.md$/.test(x))) real.add(path.relative(ROOT, f).split(path.sep).join('/'));
  let out = '';
  try { out = git(['grep', '-I', '-l', '-E', 'specs/[a-z0-9/-]+\\.(md|html)']); } catch { return []; }
  const stale = [];
  for (const file of [...out.split('\n'), ...laidFiles(ROOT)].filter((f) => f && !HISTORY.test(f) && !FIXTURES.test(f))) {
    for (const p of staleSpecPaths(fs.readFileSync(path.join(ROOT, file), 'utf8'), real)) stale.push({ file, path: p });
  }
  return stale;
}

/** Règle 22 — les conventions des specs que la PR touche ; chaque entrée est une phrase d'échec. */
function specConventionFailures(mb, root = ROOT) {
  const failures = [];
  const status = git(['diff', '--name-status', '-M', `${mb}..HEAD`, '--', 'specs/'], root).split('\n').filter(Boolean).map((l) => l.split('\t'));
  const touched = status.filter(([code]) => !code.startsWith('D')).map((cols) => ({ file: cols[cols.length - 1], before: cols[0].startsWith('R') ? cols[1] : cols[cols.length - 1] }));
  const baseFiles = new Set(git(['ls-tree', '-r', '--name-only', mb], root).split('\n').filter(Boolean));
  const baseDirs = new Set([...baseFiles].flatMap((f) => { const parts = f.split('/'); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')); }));
  // Nothing above the repository: a link that climbs out of it designates no file of it.
  const hasNow = (rel) => !rel.startsWith('..') && fs.existsSync(path.join(root, rel));
  const hasBefore = (rel) => baseFiles.has(rel) || baseDirs.has(rel);
  for (const f of notMarkdownUnderSpecs(touched.map((t) => t.file))) failures.push(`${f} : seul du Markdown vit sous specs/.`);
  for (const { file, before } of touched.filter((t) => /\.md$/.test(t.file))) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    let was = '';
    try { was = git(['show', `${mb}:${before}`], root); } catch { /* an added spec: nothing was broken before */ }
    const alreadyBroken = new Set(brokenRelativeLinks(was, before, hasBefore));
    for (const target of brokenRelativeLinks(text, file, hasNow).filter((t) => !alreadyBroken.has(t))) failures.push(`${file} : le lien relatif « ${target} » ne désigne aucun fichier.`);
    if (!NOT_A_SPEC.test(path.basename(file))) {
      // A plugin's repository has one index for all its domains.
      const indexFile = [path.posix.join(path.posix.dirname(file), 'INDEX.md'), 'specs/INDEX.md'].find(hasNow);
      if (indexFile && missingIndexLine(file, fs.readFileSync(path.join(root, indexFile), 'utf8'))) failures.push(`${file} : aucune ligne « - \`${path.posix.basename(file, '.md')}\` » dans ${indexFile}.`);
    }
  }
  // A spec the PR does not touch still links the file the PR deletes or renames.
  const gone = new Set(git(['diff', '--name-status', '-M', `${mb}..HEAD`], root).split('\n').filter(Boolean).map((l) => l.split('\t'))
    .filter(([code]) => code.startsWith('D') || code.startsWith('R')).map((cols) => cols[1]));
  if (gone.size) {
    const touchedNow = new Set(touched.map((t) => t.file));
    for (const abs of listFiles(path.join(root, 'specs'), (f) => /\.md$/.test(f))) {
      const file = path.relative(root, abs).split(path.sep).join('/');
      if (touchedNow.has(file)) continue;
      for (const target of linksToGoneFiles(fs.readFileSync(abs, 'utf8'), file, gone, hasNow)) failures.push(`${file} : le lien relatif « ${target} » désigne un fichier que la PR supprime ou renomme.`);
    }
  }
  return failures;
}

const knownSpecNames = (root = ROOT) => new Set([...readSpecs(root).keys(), ...movedIn(root).keys()]);

/**
 * The files whose citations the gate reads, as paths relative to the repository root (specs/tech/test-redundancy-audit.md rule 3:
 * the audit counts a rule's citing files from this very list).
 */
export function citationFiles(root = ROOT) {
  return [
    ...listFiles(path.join(root, 'server', 'src', 'tests'), isTestFile),
    // specs/plugins/plugins-phase-1-sdk.md rule 1 — a plugin module carries its tests in its own folder.
    ...listFiles(path.join(root, 'server', 'src', 'plugins'), (f) => /\/tests\/.*\.test\.js$/.test(f)),
    // specs/plugins/plugins-phase-1-sdk.md rule 48 — a plugin's web apps (`server/src/plugins/<id>/apps/<name>`) carry their own suites.
    ...listFiles(path.join(root, 'server', 'src', 'plugins'), (f) => /\/apps\/[^/]+\/src\/.*__tests__\/.*\.test\.jsx?$/.test(f)),
    ...listFiles(path.join(root, 'client', 'src'), isTestFile),
    // specs/hosting/control-plane-plans-and-access.md — the control plane is its own app in the same repo.
    ...listFiles(path.join(root, 'control-plane', 'server', 'src', 'tests'), isTestFile),
    ...listFiles(path.join(root, 'control-plane', 'client', 'src'), isTestFile),
  ].map((f) => path.relative(root, f).split(path.sep).join('/')).filter((f, i, all) => all.indexOf(f) === i);
}

function readCitations(knownSpecs, root = ROOT, files = citationFiles(root)) {
  const out = [];
  for (const rel of files) {
    const f = path.join(root, rel);
    for (const c of parseCitations(fs.readFileSync(f, 'utf8'), knownSpecs)) out.push({ ...c, file: rel });
  }
  return out;
}

const git = (args, root = ROOT) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Les règles ajoutées / modifiées par un diff de `specs/`, par spec. `specsNow` est la lecture des
 * specs APRÈS changement (nom → règles de la section « Functional rules ») : elle donne l'exemption
 * éventuelle — une règle peut naître déjà déclarée non testable — et elle écarte les lignes
 * numérotées qui ne sont pas des règles (règle 2) : un plan de test, une étude, des questions
 * ouvertes ont aussi des listes « 1. », que le diff ne sait pas situer dans la spec.
 *
 * @returns {{addedRules: Array, modifiedRules: Array}}
 */
export function rulesChangedInDiff(diff, specsNow) {
  const added = [];
  const modified = [];
  let spec = null;
  for (const line of String(diff || '').split('\n')) {
    if (line.startsWith('+++ ')) {
      const head = line.match(/^\+\+\+ b\/specs\/(?:[a-z0-9-]+\/)*([a-z0-9-]+)\.md/i);
      spec = head && !NOT_A_SPEC.test(`${head[1]}.md`) ? head[1].toLowerCase() : null;
      continue;
    }
    if (!spec) continue;
    const plus = line.startsWith('+') && !line.startsWith('+++') ? line.slice(1) : null;
    const minus = line.startsWith('-') && !line.startsWith('---') ? line.slice(1) : null;
    const m = (plus ?? '').match(RULE_LINE);
    if (m) added.push({ spec, rule: m[1].toLowerCase() });
    const mm = (minus ?? '').match(RULE_LINE);
    if (mm) modified.push({ spec, rule: mm[1].toLowerCase() });
  }
  const ruleOf = (r) => (specsNow.get(r.spec) || []).find((x) => x.id === r.rule);
  const isRule = (r) => Boolean(ruleOf(r));
  // Une règle présente des deux côtés du diff a été reformulée, pas ajoutée.
  const removedKeys = new Set(modified.map((r) => `${r.spec}:${r.rule}`));
  return {
    addedRules: added
      .filter((r) => isRule(r) && !removedKeys.has(`${r.spec}:${r.rule}`))
      .map((r) => ({ ...r, exempt: Boolean(ruleOf(r).exempt), ...(ruleOf(r).pending ? { pending: true } : {}) })),
    modifiedRules: modified.filter((r) => isRule(r) && added.some((a) => a.spec === r.spec && a.rule === r.rule)),
  };
}

// Règle 14 : une spec pas encore livrée (Status « Draft » ou « Approved ») décrit ce qu'on va
// construire. Une PR de spec seule doit pouvoir la poser ou l'approuver sans tests décoratifs ; mais
// rien ne doit passer à travers : voir `specTransitions` et `exemptCitations`.
// « In progress » (règle 18) n'en fait pas partie : la spec est livrée par morceaux, le code peut la citer.
const UNDELIVERED = /^\s*(draft|approved)\b/i;

/** Le Status de la spec dit-il « pas encore livrée » (Draft ou Approved) ? */
export function isUndelivered(markdown) {
  const status = String(markdown || '').match(/^\|\s*\*\*Status\*\*\s*\|([^\n]*)$/m);
  return Boolean(status && UNDELIVERED.test(status[1]));
}

/** « Draft » seulement — l'état d'avant toute approbation. */
export function isDraft(markdown) {
  const status = String(markdown || '').match(/^\|\s*\*\*Status\*\*\s*\|([^\n]*)$/m);
  return Boolean(status && /^\s*draft\b/i.test(status[1]));
}

/**
 * Règle 14, pour chaque spec touchée par la PR (`before` = son texte au merge-base, sous son ancien
 * nom si elle a été renommée ; `null` si elle n'existait pas) :
 *   - exemptée : non livrée APRÈS la PR, et au merge-base absente ou Draft. Une spec déjà Approved
 *     au merge-base reste soumise à la barrière comme avant ; une spec livrée qu'on repasse en Draft
 *     n'est jamais exemptée (ce serait un contournement) ;
 *   - livrée : non livrée au merge-base, livrée après — TOUTES ses règles sont exigées.
 *
 * @param {Array<{name: string, before: (string|null), now: string}>} touched
 * @returns {{exempt: Set<string>, delivered: Set<string>}}
 */
export function specTransitions(touched = []) {
  const exempt = new Set();
  const delivered = new Set();
  for (const { name, before, now } of touched) {
    const nowPending = isUndelivered(now);
    const wasPending = before != null && isUndelivered(before);
    if (nowPending && (before == null || isDraft(before))) exempt.add(name);
    else if (!nowPending && wasPending) delivered.add(name);
  }
  return { exempt, delivered };
}

/**
 * Applique la règle 14 au résultat de `rulesChangedInDiff` : les règles d'une spec exemptée sortent
 * du contrôle ; celles d'une spec livrée y entrent toutes, comme si elles venaient d'être écrites.
 */
export function applyDraftStatus({ addedRules = [], modifiedRules = [] } = {}, { exempt = new Set(), delivered = new Set(), specsNow = new Map() } = {}) {
  const keep = (r) => !exempt.has(r.spec);
  const added = addedRules.filter(keep);
  for (const spec of delivered) {
    for (const rule of specsNow.get(spec) || []) {
      if (!added.some((a) => a.spec === spec && a.rule === rule.id)) added.push({ spec, rule: rule.id, exempt: Boolean(rule.exempt), ...(rule.pending ? { pending: true } : {}) });
    }
  }
  return {
    addedRules: added,
    modifiedRules: modifiedRules.filter((r) => keep(r) && !delivered.has(r.spec)),
  };
}

/**
 * Règle 14, second verrou : du code ne part pas contre une spec non livrée. Lit un diff unifié de
 * la PR HORS `specs/` et `docs/` (les résumés HTML d'une spec la citent légitimement) et renvoie
 * chaque ligne AJOUTÉE qui nomme `specs/<x>.md` d'une spec exemptée.
 *
 * @returns {Array<{file: string, spec: string}>}
 */
export function exemptCitations(diff, exempt = new Set()) {
  const out = [];
  let file = null;
  for (const line of String(diff || '').split('\n')) {
    const head = line.match(/^\+\+\+ b\/(.+)$/);
    if (head) { file = head[1]; continue; }
    if (!file || /^(specs|docs)\//.test(file) || !line.startsWith('+') || line.startsWith('+++')) continue;
    for (const m of line.matchAll(SPEC_MENTION)) {
      const spec = m[1].toLowerCase();
      if (exempt.has(spec) && !out.some((o) => o.file === file && o.spec === spec)) out.push({ file, spec });
    }
  }
  return out;
}

/** `git diff --name-status -M` → [{ path, from }] pour les specs touchées (`from` = ancien chemin). */
export function parseNameStatus(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const code = parts[0].trim();
    if (code.startsWith('D')) continue;
    const isMove = /^[RC]/.test(code);
    const from = isMove ? parts[1] : (code.startsWith('A') ? null : parts[1]);
    const to = isMove ? parts[2] : parts[1];
    if (/^specs\/(?:[a-z0-9-]+\/)*[^/]+\.md$/.test(to) && !NOT_A_SPEC.test(path.basename(to))) out.push({ path: to, from });
  }
  return out;
}

function changedRules(base, root = ROOT) {
  const specsNow = readSpecs(root);
  const mb = git(['merge-base', base, 'HEAD'], root).trim();
  const changed = rulesChangedInDiff(git(['diff', '--unified=0', '-M', `${mb}..HEAD`, '--', 'specs/'], root), specsNow);
  const touched = [];
  for (const { path: f, from } of parseNameStatus(git(['diff', '--name-status', '-M', `${mb}..HEAD`, '--', 'specs/'], root))) {
    let now = '';
    try { now = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    let before = null;
    if (from) {
      try { before = execFileSync('git', ['show', `${mb}:${from}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { before = null; }
    }
    touched.push({ name: path.basename(f, '.md').toLowerCase(), before, now });
  }
  const { exempt, delivered } = specTransitions(touched);
  const outside = git(['diff', '--unified=0', `${mb}..HEAD`, '--', '.', ':(exclude)specs/', ':(exclude)docs/'], root);
  return { ...applyDraftStatus(changed, { exempt, delivered, specsNow }), exempt, codeCitations: exemptCitations(outside, exempt) };
}

/**
 * specs/plugins/plugin-specs-in-their-repositories.md rule 12 — la même barrière, dans le dépôt d'un plugin, contre son
 * `origin/main` : règle ajoutée sans test, code contre une spec non livrée, numéro pris deux fois, conventions des specs.
 * Les tests sont ceux du dépôt (`.core/`, ignoré par git, n'en est pas).
 *
 * @returns {{skipped: string}|{failures: string[], uncommitted: boolean}}
 */
export function cloneGate(clone, base = 'origin/main') {
  if (!fs.existsSync(path.join(clone, 'specs'))) return { skipped: 'no specs/' };
  if (!fs.existsSync(path.join(clone, '.git'))) return { skipped: 'not a git clone' };
  try { git(['rev-parse', '--verify', '-q', base], clone); } catch { return { skipped: `no ${base}` }; }
  let mb;
  try { mb = git(['merge-base', base, 'HEAD'], clone).trim(); } catch { return { skipped: `no common history with ${base} (shallow clone)` }; }
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], clone).split('\0')
    .filter((f) => f && !/(^|\/)node_modules\//.test(f) && isTestFile(`/${f}`) && fs.existsSync(path.join(clone, f)));
  const { addedRules, modifiedRules, codeCitations } = changedRules(base, clone);
  const citedAfter = new Set(readCitations(knownSpecNames(clone), clone, files).map((c) => `${c.spec}:${c.rule}`));
  const entries = readSpecEntries(path.join(clone, 'specs'));
  return {
    uncommitted: git(['status', '--porcelain', '--', 'specs'], clone).trim() !== '',
    failures: [
      ...gateVerdict({ addedRules, modifiedRules, citedAfter }).failures.map((f) => `${f.spec} rule ${f.rule}: added without a test citing it`),
      ...codeCitations.map((c) => `${c.file} cites ${c.spec}, which is not delivered (Status Draft or Approved)`),
      ...rulesInBothHalves(entries).map((d) => `${d.spec}: rule ${d.rules.join(', ')} belongs to the other half (« Split with »)`),
      ...specsWithDuplicates(entries).map((d) => `${d.spec}: rule ${d.rules.join(', ')} numbered twice`),
      ...specConventionFailures(mb, clone),
    ],
  };
}

function report({ specName }) {
  const moved = movedIn(ROOT);
  const elsewhere = elsewhereIn(readSpecEntries());
  const { specs, orphans } = buildCoverage(readSpecs(), readCitations(knownSpecNames()), { moved, elsewhere });
  if (specName) {
    const one = specs.find((s) => s.name === specName.replace(/\.md$/, '').toLowerCase());
    if (!one) { console.error(`Spec inconnue ou sans règles : ${specName}`); process.exit(2); }
    console.log(`\n${shown(one.name)} — ${one.covered}/${one.total} règles couvertes` +
      (one.exempt ? ` (${one.exempt} sans test, déclarées)` : ''));
    const real = new Set((readSpecs().get(one.name) || []).map((r) => r.id));
    for (const [rule, files] of [...one.files.entries()].sort()) {
      // Une citation vers un numéro que la spec n'a pas ne prouve rien : elle est listée à part,
      // sinon elle se lirait comme une couverture.
      if (real.has(rule)) console.log(`  règle ${rule.padEnd(6)} ← ${files.join(', ')}`);
    }
    if (one.missing.length) console.log(`  MANQUANTES : ${one.missing.join(', ')}`);
    if (one.pendingCited.length) console.log(`  EN ATTENTE bien que citées (non prouvées) : ${one.pendingCited.join(', ')}`);
    const stale = [...one.files.keys()].filter((r) => !real.has(r));
    if (stale.length) console.log(`  citations orphelines (numéro absent de la spec) : ${stale.sort().join(', ')}`);
    return 0;
  }
  const ownPr = specsPendingOnTheirOwnPr(readSpecEntries());
  let total = 0; let covered = 0; let exempt = 0; let pending = 0;
  for (const s of specs) { total += s.total; covered += s.covered; exempt += s.exempt; pending += s.pending; }
  console.log('');
  for (const s of specs.filter((x) => x.missing.length > 0)) {
    console.log(`${shown(s.name).padEnd(72)} ${String(s.covered).padStart(3)}/${String(s.total).padEnd(3)}  manquantes : ${s.missing.join(', ')}`);
  }
  const pct = total ? Math.round((covered / total) * 100) : 0;
  for (const s of specs.filter((x) => x.pendingCited.length)) {
    console.log(`⚠ ${shown(s.name)} : règle(s) citée(s) par un test mais encore « Pending » (${s.pendingCited.join(', ')}) : annoncées en attente, non prouvées.`);
  }
  console.log(`\nTotal : ${total} règles, ${covered} couvertes (${pct} %), ${exempt} déclarées sans test${pending ? `, ${pending} en attente (Pending)` : ''}.`);
  if (orphans.length) {
    console.log(`\nCitations orphelines (spec ou règle inexistante) : ${orphans.length}`);
    for (const o of orphans.slice(0, 15)) console.log(`  ${o.file} → ${shown(o.spec)} règle ${o.rule} (${o.why})`);
    if (orphans.length > 15) console.log(`  … et ${orphans.length - 15} autres`);
  }
  const stalePaths = trackedStalePaths();
  if (stalePaths.length) {
    console.log(`\nChemins de spec périmés (fichier inexistant) : ${stalePaths.length}`);
    for (const x of stalePaths.slice(0, 15)) console.log(`  ${x.file} → ${x.path}`);
    if (stalePaths.length > 15) console.log(`  … et ${stalePaths.length - 15} autres`);
  }
  for (const d of ownPr) console.error(`✗ ${shown(d.spec)} : règle(s) « Pending — PR ${d.pr} » (${d.rules.join(', ')}) alors que la spec est « In progress — PR ${d.pr} ».`);
  return ownPr.length ? 1 : 0;
}

function gate(base) {
  const entries = readSpecEntries();
  readSpecs();
  const sameName = duplicateSpecNames(entries);
  if (sameName.length) {
    for (const d of sameName) console.error(`✗ deux specs portent le nom « ${d.name} » : ${d.paths.join(', ')}.`);
    console.error('\n  Le nom d\'une spec est son identité, quel que soit son dossier : renommez la plus récente.');
    return 1;
  }
  const taken = unsplitMovedSpecs(entries, movedIn(ROOT));
  if (taken.length) {
    for (const d of taken) console.error(`✗ ${d.path} : l'index donne le nom « ${d.spec} » au dépôt ${d.repo}.`);
    console.error('\n  Un nom de spec est unique entre GuestFlow et les plugins : renommez-la, ou déclarez la coupe dans son en-tête');
    console.error('  (« | **Split with** | `guestflow-plugin-<id>`: rules 3, 7-12 | », les règles tenues par l\'autre moitié).');
    return 1;
  }
  const twoHalves = rulesInBothHalves(entries);
  if (twoHalves.length) {
    for (const d of twoHalves) console.error(`✗ ${shown(d.spec)} : règle(s) ${d.rules.join(', ')} écrite(s) ici et données à l'autre moitié par « Split with ».`);
    return 1;
  }
  const duplicates = specsWithDuplicates(entries);
  if (duplicates.length) {
    for (const d of duplicates) console.error(`✗ ${shown(d.spec)} : numéro(s) porté(s) par plusieurs règles du §3 : ${d.rules.join(', ')}.`);
    console.error('\n  Un numéro de règle est une identité : la règle la plus récente prend le prochain numéro libre, et ses citations la suivent.');
    return 1;
  }
  const stale = specsWithStalePending(entries);
  if (stale.length) {
    for (const d of stale) console.error(`✗ ${shown(d.spec)} : règle(s) encore « Pending » (${d.rules.join(', ')}) alors que la spec n'est plus « In progress ».`);
    console.error('\n  « Pending » ne vaut que tant que la spec est « In progress » : citez la règle par un test, ou déclarez-la « Sans test ».');
    return 1;
  }
  const ownPr = specsPendingOnTheirOwnPr(entries);
  if (ownPr.length) {
    for (const d of ownPr) console.error(`✗ ${shown(d.spec)} : règle(s) « Pending — PR ${d.pr} » (${d.rules.join(', ')}) alors que la spec est « In progress — PR ${d.pr} » : PR ${d.pr} ne peut pas laisser du travail de PR ${d.pr} en attente.`);
    console.error('\n  Livrez la règle et retirez sa ligne Pending, ou renvoyez-la à la PR suivante.');
    return 1;
  }
  const { addedRules, modifiedRules, exempt, codeCitations } = changedRules(base);
  const citedAfter = new Set(readCitations(knownSpecNames()).map((c) => `${c.spec}:${c.rule}`));
  const verdict = gateVerdict({ addedRules, modifiedRules, citedAfter });
  const mb = git(['merge-base', base, 'HEAD']).trim();
  const changedFiles = new Set([...git(['diff', '--name-only', `${mb}..HEAD`]).split('\n').filter(Boolean),
    ...laidFiles(ROOT, changedLockIds(base, { root: ROOT }))]);
  const citedAtBase = (file) => {
    let before = '';
    try { before = git(['show', `${mb}:${file}`]); } catch { return new Set(); }
    return new Set(parseCitations(before, knownSpecNames()).map((c) => `${c.spec}:${c.rule}`));
  };
  const laid = new Set(laidFiles(ROOT));
  const allOrphans = [...new Map(newOrphans(buildCoverage(readSpecs(), readCitations(knownSpecNames()), { moved: movedIn(ROOT), elsewhere: elsewhereIn(entries) }).orphans, changedFiles, citedAtBase)
    .map((o) => [`${o.file}|${o.spec}|${o.rule}`, o])).values()];
  // A laid plugin cites its own specs, which GuestFlow does not hold: its own gate judges them (plugin-specs-in-their-repositories.md rules 7, 12).
  for (const o of allOrphans.filter((x) => laid.has(x.file))) console.error(`⚠ ${o.file} cite ${shown(o.spec)} règle ${o.rule} (${o.why} ici).`);
  const orphans = allOrphans.filter((o) => !laid.has(o.file));
  if (orphans.length) {
    for (const o of orphans) console.error(`✗ ${o.file} cite ${shown(o.spec)} règle ${o.rule} (${o.why}).`);
    console.error('\n  Une citation doit retomber sur une règle : corrigez le numéro, ou nommez la bonne spec sur la ligne.');
    return 1;
  }
  // In a laid plugin it only warns: the lock moves once the version is published, and a published version never changes.
  const changedStale = trackedStalePaths().filter((x) => changedFiles.has(x.file));
  for (const x of changedStale.filter((s) => laid.has(s.file))) console.error(`⚠ ${x.file} cite ${x.path}, qui n'existe pas (à corriger dans le dépôt du plugin).`);
  const stalePaths = changedStale.filter((x) => !laid.has(x.file));
  if (stalePaths.length) {
    for (const x of stalePaths) console.error(`✗ ${x.file} cite ${x.path}, qui n'existe pas.`);
    console.error('\n  Une spec a changé de dossier ou a été supprimée : citez son chemin actuel (voir specs/INDEX.md),');
    console.error('  ou réécrivez-les : « node scripts/rewrite-spec-paths.mjs <fichiers cités ci-dessus> ».');
    return 1;
  }
  const conventions = specConventionFailures(mb);
  if (conventions.length) {
    for (const c of conventions) console.error(`✗ ${c}`);
    console.error('\n  Règle 22 : un lien relatif d\'une spec se résout, chaque spec a sa ligne dans l\'INDEX.md de son dossier,');
    console.error('  et seul du Markdown vit sous specs/ (une maquette HTML va dans docs/specs/).');
    return 1;
  }
  for (const spec of exempt) console.log(`… ${shown(spec)} : pas encore livrée (Draft / Approved), règles différées (règle 14).`);
  if (codeCitations.length) {
    for (const c of codeCitations) {
      console.error(`✗ ${c.file} cite ${shown(c.spec)}, qui n'est pas encore livrée (Draft / Approved).`);
    }
    console.error('\n  Du code ne part pas contre une spec non livrée : passez-la en « Implemented » dans la même PR');
    console.error('  (toutes ses règles devront alors être citées par un test, ou déclarées « Sans test »).');
    return 1;
  }
  for (const w of verdict.warnings) {
    console.log(`⚠ ${shown(w.spec)} règle ${w.rule} : reformulée, et toujours citée par aucun test.`);
  }
  if (verdict.ok) {
    const declared = addedRules.filter((r) => r.exempt).length;
    const deferred = addedRules.filter((r) => !r.exempt && r.pending && !citedAfter.has(`${r.spec}:${r.rule}`)).length;
    // Ne pas surestimer : une règle déclarée « sans test » n'est pas une règle prouvée, et le dire
    // autrement rendrait le contrôle rassurant à tort.
    console.log(addedRules.length
      ? `✓ ${addedRules.length} règle(s) ajoutée(s) : ${addedRules.length - declared - deferred} citée(s) par un test`
        + `${declared ? `, ${declared} déclarée(s) sans test` : ''}${deferred ? `, ${deferred} en attente (Pending)` : ''}.`
      : '✓ Aucune règle ajoutée par cette PR. (Compare le HEAD commité à --base, par défaut origin/master : sur une branche inte, passer --base origin/inte/plugins.)');
    return 0;
  }
  for (const f of verdict.failures) {
    console.error(`✗ ${shown(f.spec)} règle ${f.rule} : ajoutée par cette PR, citée par aucun test.`);
  }
  console.error('\n  Ajoutez un test qui la nomme (« specs/<spec>.md rule <n> »), ou déclarez-la non');
  console.error('  testable avec une ligne « > **Sans test** — <raison> » sous la règle dans la spec.');
  return 1;
}

function main() {
  const argv = process.argv.slice(2);
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1]; };
  if (argv.includes('--changed')) process.exit(gate(at('--base') || 'origin/master'));
  process.exit(report({ specName: at('--spec') }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
