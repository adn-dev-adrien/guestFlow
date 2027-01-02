/**
 * Reads the specs for the architecture site (specs/tech/architecture-docs-site.md rules 3 and 4): title, status,
 * numbered §3 rules, the paths §4 cites, and the `Code:` paths of the domain `INDEX.md` lines.
 * Pure functions on text; `readSpecs` is the only one that touches the disk.
 */
import fs from 'node:fs';
import path from 'node:path';
import { movedSpecsIn } from '../lib/movedSpecs.mjs';

/**
 * One list of what a repository file ends with, shared with `check.mjs` (member exemption): the code and config extensions
 * specs cite plus `svg` and `webmanifest` (client assets); `env`, `local` and images are left out so `process.env` or a `.webp` glob is not a path.
 */
export const CODE_EXT = '(?:js|jsx|mjs|cjs|ts|tsx|json|md|php|sql|yml|yaml|html|css|svg|webmanifest|sh|txt|toml|py)';
/** First path segments that make a backticked token with a slash a repository path. */
const REPO_ROOTS = new Set(['server', 'client', 'scripts', 'specs', 'docs', 'integrations', 'control-plane', 'deploy', 'changelog.d', 'versions.d', '.github', '.claude', 'src']);
/** Folders a spec may cite relative to a layer (`domains/clients/routes/clients.js` means `server/src/domains/clients/routes/clients.js`). */
export const RELATIVE_BASES = ['', 'server/src/', 'client/src/', 'server/', 'client/', 'control-plane/server/src/', 'control-plane/client/src/', 'server/src/plugins/', 'server/src/plugins/guest-app/apps/', 'integrations/wordpress/guestflow-booking/'];
/** A clause that mentions a file only to say it is gone is not a citation of live code. Bare « was », « replaces » or « migrated » say nothing of the sort. */
const GONE_CLAUSE = /\b(?:delet|remov|retir|dropp|renam|former|legacy|no longer|used to|obsolete|supersed)/i;
/** HTTP verbs written in capitals (`DELETE /api/x`) are not a deletion. */
const HTTP_VERB = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
/** A token followed by `(planned)` cites a file a later phase will create. */
const PLANNED_MARK = /^\s?\(planned\)/i;
/** Clauses of a line: table cells and sentences; a gone-marker only affects the tokens of its own clause. */
const CLAUSE_SPLIT = /\||;|\.\s/;

/** A table row whose first cell names another repository (`| solio-site | scripts/… |`): its paths are not in this tree. */
const EXTERNAL_REPO_ROW = /^\|\s*(?:solio-site|sowel)\b/i;

/** Status word of a spec's header table (`Implemented`, `Draft`, …); '' when none. */
export function parseStatus(markdown) {
  const m = String(markdown).match(/^\|\s*\*{0,2}Status\*{0,2}\s*\|\s*([^|]*)\|/im);
  if (!m) return '';
  const words = m[1].replace(/[*_`]/g, '').trim();
  const known = words.match(/\b(Draft|Approved|Implemented|Superseded|Obsolete|Abandoned|Rejected|In progress|Deferred|Pending)\b/i);
  return known ? known[1][0].toUpperCase() + known[1].slice(1).toLowerCase() : words.split(/[\s(—-]/)[0];
}

/** Lines of the section whose heading matches `heading` (sub-sections included), up to the next `## `. */
export function section(markdown, heading) {
  const lines = String(markdown).split('\n');
  const start = lines.findIndex((l) => heading.test(l));
  if (start === -1) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) if (/^##\s/.test(lines[i])) { end = i; break; }
  return lines.slice(start + 1, end);
}

/** The numbered rules of §3: `{ id, text }`, text trimmed to one short line. */
export function parseRuleTexts(markdown) {
  const rules = [];
  let current = null;
  for (const line of section(markdown, /^##\s+3[.\s]/)) {
    const m = line.match(/^\s*(\d+[a-z]?)\.\s+(.*)$/i);
    if (m) { current = { id: m[1].toLowerCase(), text: m[2] }; rules.push(current); continue; }
    if (current && /^\s+\S/.test(line) && current.text.length < 400) current.text += ` ${line.trim()}`;
    else if (!line.trim()) current = null;
  }
  const seen = new Set();
  return rules.filter((r) => (seen.has(r.id) ? false : seen.add(r.id))).map((r) => ({
    id: r.id,
    text: r.text.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 190),
  }));
}

/** True when a backticked token looks like a repository path. */
export function looksLikePath(token) {
  if (token && token.includes('{')) { const forms = expandBraces(token); return forms.length > 0 && forms.every((f) => !f.includes('{') && looksLikePath(f)); }
  if (!token || /[\s<>()=,;:$|'"\\]|\.\.\.|…/.test(token)) return false;
  if (token.startsWith('/') || token.startsWith('~') || /^https?:/.test(token) || token.includes('//')) return false;
  if (/^[\w.-]+@/.test(token) || /^\d/.test(token)) return false;
  // The E2E suites live in `guestflow-e2e` (specs/tech/e2e-repository.md §4.2): a spec may still name one of their files.
  if (token.startsWith('e2e/')) return false;
  const hasExt = new RegExp(`\\.${CODE_EXT}$`).test(token);
  const first = token.split('/')[0];
  if (token.includes('/')) return hasExt || token.endsWith('/') || REPO_ROOTS.has(first) || /^(?:routes|controllers|models|utils|middleware|components|pages|hooks|constants|services|plugins)\//.test(token);
  return hasExt && !/^v?\d/.test(token);
}

/** The path-like tokens of some lines, each with whether its line says the file is gone. */
export function pathTokens(lines) {
  const out = [];
  for (const line of lines) {
    if (EXTERNAL_REPO_ROW.test(line)) continue;
    for (const clause of line.split(CLAUSE_SPLIT)) {
      const gone = GONE_CLAUSE.test(clause.replace(/`[^`\n]*`/g, ' ').replace(HTTP_VERB, ' '));
      for (const m of clause.matchAll(/(~~)?`([^`\n]+)`(~~)?/g)) {
        const token = m[2].trim().replace(/[.,;]+$/, '').replace(/#L?\d+.*$/, '').replace(/:\d+(?:-\d+)?$/, '');
        if (looksLikePath(token)) out.push({ token, gone: gone || Boolean(m[1] && m[3]), planned: PLANNED_MARK.test(clause.slice(m.index + m[0].length)) });
      }
    }
  }
  return out;
}

/**
 * One spec.
 * @param {string} rel  path from the repo root, e.g. `specs/tech/architecture-docs-site.md`
 */
export function parseSpec(rel, markdown) {
  const id = rel.replace(/^specs\//, '').replace(/\.md$/, '');
  const title = (String(markdown).match(/^#\s+(.+)$/m) || [, id])[1].trim();
  return {
    id,
    path: rel,
    title,
    status: parseStatus(markdown),
    rules: parseRuleTexts(markdown),
    cited: pathTokens(section(markdown, /^##\s+4[.\s]/)),
  };
}

/** `Code:` citations (`{ token, gone }`) of the lines of a domain `INDEX.md`, keyed by the spec id (`<domain>/<name>`). */
export function parseIndexCitations(domain, markdown) {
  const out = {};
  for (const line of String(markdown).split('\n')) {
    const m = line.match(/^\s*[-*]\s+`([^`]+)`(?:.*?\bCode:\s*(.*)|.*\bRepo:.*)$/);
    if (!m) continue;
    // A moved spec has no file here (specs/plugins/plugin-specs-in-their-repositories.md rule 7): its line says how strict to be.
    const moved = movedSpecsIn(domain, line)[0];
    out[`${domain}/${m[1]}`] = Object.assign(pathTokens([m[2] || '']), moved && { movedTo: moved.repo, status: line.includes('[Draft]') ? 'Draft' : 'Implemented' });
  }
  return out;
}

/** `Code:` paths of the lines of a domain `INDEX.md`, keyed by the spec id (`<domain>/<name>`). */
export function parseIndexCode(domain, markdown) {
  return Object.fromEntries(Object.entries(parseIndexCitations(domain, markdown)).map(([id, list]) => [id, list.map((t) => t.token)]));
}

/** Reads every spec of the repository. */
export function readSpecs(root) {
  const specs = [];
  const indexCode = {};
  const indexCited = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { walk(rel); continue; }
      if (!e.name.endsWith('.md')) continue;
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      if (e.name === 'INDEX.md') { const cited = parseIndexCitations(path.posix.basename(dir), text); Object.assign(indexCited, cited); Object.assign(indexCode, parseIndexCode(path.posix.basename(dir), text)); continue; }
      if (/^(?:TEMPLATE|README|ROADMAP)\.md$/.test(e.name)) continue;
      specs.push(parseSpec(rel, text));
    }
  };
  walk('specs');
  return { specs: specs.sort((a, b) => a.id.localeCompare(b.id)), indexCode, indexCited };
}

/* ------------------------------------------------------------------ resolution against the tree */

/** Expands `{a,b}` groups (nested too) into plain globs. */
export function expandBraces(glob) {
  const open = glob.indexOf('{');
  if (open === -1) return [glob];
  let depth = 0;
  let close = -1;
  for (let i = open; i < glob.length; i += 1) {
    if (glob[i] === '{') depth += 1;
    else if (glob[i] === '}') { depth -= 1; if (depth === 0) { close = i; break; } }
  }
  if (close === -1) return [glob];
  const inner = glob.slice(open + 1, close);
  const parts = [];
  let d = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === '{') d += 1;
    else if (inner[i] === '}') d -= 1;
    else if (inner[i] === ',' && d === 0) { parts.push(inner.slice(start, i)); start = i + 1; }
  }
  parts.push(inner.slice(start));
  return parts.flatMap((p) => expandBraces(glob.slice(0, open) + p + glob.slice(close + 1)));
}

/** Glob (`*`, `**`, `?`, `{a,b}`) → RegExp over `/`-separated paths. */
export function globToRegExp(glob) {
  const one = (g) => {
    let re = '';
    for (let i = 0; i < g.length; i += 1) {
      const c = g[i];
      if (c === '*') {
        if (g[i + 1] === '*') {
          i += 1;
          if (g[i + 1] === '/') { re += '(?:.*\\/)?'; i += 1; } else re += '.*';
        } else re += '[^/]*';
      } else if (c === '?') re += '[^/]';
      else re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
    }
    return re;
  };
  return new RegExp(`^(?:${expandBraces(glob).map(one).join('|')})$`);
}

/** A queryable view of the tracked files: exact set, files per directory, files per base name. */
export function buildTree(allFiles) {
  const fileSet = new Set(allFiles);
  const dirs = new Map();
  const byBase = new Map();
  for (const f of allFiles) {
    const b = f.slice(f.lastIndexOf('/') + 1);
    (byBase.get(b) || byBase.set(b, []).get(b)).push(f);
    let i = f.indexOf('/');
    while (i !== -1) { const d = f.slice(0, i); (dirs.get(d) || dirs.set(d, []).get(d)).push(f); i = f.indexOf('/', i + 1); }
  }
  return { all: allFiles, fileSet, dirs, byBase };
}

/**
 * Files a cited token designates: an exact file, a directory (every file under it) or a glob; tried as written and
 * under the layer folders specs abbreviate. A bare file name is looked up by base name.
 * @param {string} token
 * @param {ReturnType<typeof buildTree>} tree
 */
export function resolveCited(token, tree) {
  const clean = token.replace(/^\.\//, '');
  const isGlob = /[*?{]/.test(clean);
  for (const base of RELATIVE_BASES) {
    const candidate = base + clean;
    if (isGlob) { const re = globToRegExp(candidate); const hit = tree.all.filter((f) => re.test(f)); if (hit.length) return hit; continue; }
    const dir = candidate.replace(/\/+$/, '');
    if (tree.fileSet.has(dir)) return [dir];
    if (tree.dirs.has(dir)) return tree.dirs.get(dir);
  }
  if (!clean.includes('/')) return tree.byBase.get(clean) || [];
  const tail = clean.replace(/\/+$/, '');
  if (isGlob) return [];
  const hit = tree.all.filter((f) => f.endsWith(`/${tail}`) || f.includes(`/${tail}/`));
  return hit;
}

/**
 * Files a root-anchored token (`server/src/…`) designates, written exactly as is: a file, a directory or a glob from the
 * repository root. No layer folder is prepended and no suffix is tried, so a dead path stays dead even when another
 * layer holds a file with the same tail (`control-plane/server/src/routes/fleet.js`).
 */
export function resolveExact(token, tree) {
  const clean = token.replace(/^\.\//, '');
  if (clean.includes('{')) {
    const parts = expandBraces(clean).map((alt) => resolveExact(alt, tree));
    return parts.every((p) => p.length) ? parts.flat() : [];
  }
  if (/[*?{]/.test(clean)) {
    const re = globToRegExp(clean.replace(/\/+$/, ''));
    const files = tree.all.filter((f) => re.test(f));
    if (files.length || !clean.endsWith('/')) return files;
    return [...tree.dirs.keys()].filter((d) => re.test(d)).flatMap((d) => tree.dirs.get(d));
  }
  const dir = clean.replace(/\/+$/, '');
  if (tree.fileSet.has(dir)) return [dir];
  return tree.dirs.get(dir) || [];
}
