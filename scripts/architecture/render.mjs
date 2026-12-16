/**
 * Turns the model, the extraction and the specs into the data of the site (`buildSite`) and into one
 * self-contained HTML file (`renderHtml`). specs/tech/architecture-docs-site.md rules 3, 6, 11, 12, 13.
 *
 * The layout of every diagram is computed here, at build time, so the browser only draws: each view is a list of
 * boxes with coordinates and a list of edges. Pure functions; `renderHtml` reads the template folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { componentKey } from './check.mjs';
import { resolveCited } from './specs.mjs';

const TEMPLATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'template');

/** How many module boxes a component diagram draws at most (rule 13); the rest sit in the collapsible list. */
export const MAX_MODULES = 12;
/** Exports a module box lists before folding the rest behind « + N more ». */
export const MAX_EXPORT_ROWS = 7;
/** Tables an ER diagram draws at most. */
export const MAX_ER_TABLES = 14;
/** A cited folder that resolves to more files than this is too broad to say anything about one box: it links nothing. */
export const MAX_LINKED_FILES = 40;
/** Edges a component or module diagram draws at most. */
export const MAX_EDGES = 36;

const W = 1000;
const clip = (text, max) => (text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text);
const base = (p) => p.slice(p.lastIndexOf('/') + 1);
const dirOf = (p) => p.slice(0, p.lastIndexOf('/'));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ------------------------------------------------------------------ layout helpers */

/** Places boxes of unequal height in `cols` columns, each box in the shortest column. Mutates x, y; returns the height. */
export function masonry(nodes, { cols, colWidth, gap = 20, left = 20, top = 20 }) {
  const heights = new Array(cols).fill(top);
  for (const n of nodes) {
    let c = 0;
    for (let i = 1; i < cols; i += 1) if (heights[i] < heights[c]) c = i;
    n.x = left + c * (colWidth + gap);
    n.y = heights[c];
    heights[c] += n.h + gap;
  }
  return Math.max(...heights) + 10;
}

/** Regular grid of equal boxes. Mutates x, y; returns the height used. */
function grid(nodes, { cols, w, h, gap, left, top }) {
  nodes.forEach((n, i) => {
    n.x = left + (i % cols) * (w + gap);
    n.y = top + Math.floor(i / cols) * (h + gap);
    n.w = w;
    n.h = h;
  });
  return top + Math.ceil(nodes.length / cols) * (h + gap);
}

/* ------------------------------------------------------------------ facts about files */

const routeRow = (r, prefix) => `${r.method.padEnd(4)} ${(prefix || '') + (r.path === '/' && prefix ? '' : r.path)}`;

/** Rows of a module box: routes first, then exports, then the tables it touches. */
export function moduleRows(a) {
  const rows = [];
  const routes = a.routes.filter((r) => r.method !== 'USE');
  if (routes.length) {
    for (const r of routes.slice(0, 5)) rows.push(routeRow(r, a.mountedAt));
    if (routes.length > 5) rows.push(`+ ${routes.length - 5} more routes`);
  }
  const names = a.exports.filter((e) => e !== 'router');
  if (names.length) {
    if (rows.length) rows.push('— exports —');
    const room = Math.max(3, MAX_EXPORT_ROWS - (routes.length ? Math.min(routes.length, 5) : 0));
    const shown = names.slice(0, room);
    for (let i = 0; i < shown.length; i += 2) rows.push(shown.slice(i, i + 2).map((n) => `${n}()`).join('  '));
    if (names.length > room) rows.push(`+ ${names.length - room} more`);
  }
  const t = a.tables;
  if (t.read.length || t.write.length) {
    rows.push('— tables —');
    if (t.write.length) rows.push(`✎ ${t.write.slice(0, 3).join(', ')}${t.write.length > 3 ? ` +${t.write.length - 3}` : ''}`);
    if (t.read.length) rows.push(`⌕ ${t.read.slice(0, 3).join(', ')}${t.read.length > 3 ? ` +${t.read.length - 3}` : ''}`);
  }
  return rows.map((r) => clip(r, 40));
}

const rowsHeight = (rows) => 62 + rows.length * 17 + 10;

/* ------------------------------------------------------------------ the data of the site */

/**
 * @param {object} ctx  { model, files, analysis, specs, indexCode, tree, mapping, specCheck, stamp }
 * @returns {{meta:object, views:Record<string,object>, files:object[], fileIndex:Record<string,number>, tables:object[], specs:object[], components:object[], sequences:object[]}}
 */
export function buildSite(ctx) {
  const { model, files, analysis, specs, indexCode, tree, mapping, specCheck, stamp } = ctx;
  const owner = mapping.owner;
  const fileIndex = Object.fromEntries(files.map((f, i) => [f, i]));
  const compByKey = new Map(model.components.map((c) => [componentKey(c), c]));
  const containerById = new Map(model.containers.map((c) => [c.id, c]));
  const compFiles = new Map(model.components.map((c) => [componentKey(c), []]));
  for (const f of files) compFiles.get(owner.get(f)).push(f);

  /* ---- specs ↔ files ↔ components (rule 3) */
  const analysed = new Set(files);
  const specLinks = new Map(); // spec id → Set(file)
  const fileSpecs = new Map(); // file → Set(spec id)
  const link = (id, token, exactOnly) => {
    const hit = resolveCited(token, tree).filter((f) => analysed.has(f));
    if (!hit.length || hit.length > MAX_LINKED_FILES) return;
    if (!specLinks.has(id)) specLinks.set(id, new Set());
    hit.forEach((f) => specLinks.get(id).add(f));
    if (hit.length <= 3 || exactOnly) hit.forEach((f) => { if (!fileSpecs.has(f)) fileSpecs.set(f, new Set()); fileSpecs.get(f).add(id); });
  };
  for (const s of specs) {
    for (const c of s.cited) if (!c.gone) link(s.id, c.token, false);
    for (const token of indexCode[s.id] || []) link(s.id, token, false);
  }
  const deadBySpec = new Map();
  for (const d of specCheck.dead) { if (!deadBySpec.has(d.spec)) deadBySpec.set(d.spec, []); deadBySpec.get(d.spec).push({ token: d.token, blocking: d.blocking }); }

  const compSpecs = new Map();
  const specComps = new Map();
  for (const [id, set] of specLinks) {
    const counts = new Map();
    for (const f of set) { const k = owner.get(f); counts.set(k, (counts.get(k) || 0) + 1); }
    specComps.set(id, [...counts].sort((a, b) => b[1] - a[1]).map(([k]) => k));
    for (const k of counts.keys()) { if (!compSpecs.has(k)) compSpecs.set(k, []); compSpecs.get(k).push(id); }
  }

  /* ---- component-level facts: tables, lines, edges */
  const tableKey = (scope, name) => `${scope}:${name}`;
  const tableIndex = new Map(analysis.tables.map((t, i) => [tableKey(t.scope, t.name), i]));
  const scopeOfFile = (f) => (f.startsWith('control-plane/') ? 'control-plane' : 'core');
  const compTables = new Map(); // key → Map(tableIdx → {r, w})
  const tableFiles = new Map(); // tableIdx → [file]
  for (const f of files) {
    const a = analysis.files[f];
    if (!a.tables.read.length && !a.tables.write.length) continue;
    const m = compTables.get(owner.get(f)) || compTables.set(owner.get(f), new Map()).get(owner.get(f));
    for (const [kind, names] of [['r', a.tables.read], ['w', a.tables.write]]) {
      for (const n of names) {
        const idx = tableIndex.get(tableKey(scopeOfFile(f), n));
        if (idx === undefined) continue;
        const e = m.get(idx) || m.set(idx, { r: 0, w: 0 }).get(idx);
        e[kind] += 1;
        if (!tableFiles.has(idx)) tableFiles.set(idx, []);
        tableFiles.get(idx).push(fileIndex[f]);
      }
    }
  }

  /* ---- read views (specs/tech/owner-read-views.md rule 12): per projected table, the view, its owner, its columns and its readers */
  const viewsByTable = new Map();
  for (const f of files) for (const v of analysis.files[f].views?.published || []) {
    if (!v.table) continue;
    const readers = files.filter((g) => analysis.files[g].views?.read.includes(v.name)).map((g) => fileIndex[g]);
    if (!viewsByTable.has(v.table)) viewsByTable.set(v.table, []);
    viewsByTable.get(v.table).push({ n: v.name, o: owner.get(f), c: v.columns, r: readers });
  }

  const compEdges = new Map(); // "a|b" → weight
  for (const f of files) for (const t of analysis.files[f].resolved) {
    const a = owner.get(f);
    const b = owner.get(t);
    if (!b || a === b) continue;
    const k = `${a}|${b}`;
    compEdges.set(k, (compEdges.get(k) || 0) + 1);
  }

  /* ---- files table (compact; indices instead of paths) */
  const fileList = files.map((f) => {
    const a = analysis.files[f];
    const rec = { p: f, l: a.lines, c: owner.get(f) };
    if (a.exports.length) rec.e = a.exports.slice(0, 60);
    if (a.functions.length) rec.f = a.functions.length;
    if (a.routes.length) rec.r = a.routes.slice(0, 30).map((r) => routeRow(r, a.mountedAt));
    if (a.tables.read.length) rec.tr = a.tables.read;
    if (a.tables.write.length) rec.tw = a.tables.write;
    if (a.resolved.length) rec.i = a.resolved.map((t) => fileIndex[t]);
    if (a.importedBy.length) rec.b = a.importedBy.length;
    if (a.classes.length) rec.k = a.classes.map((c) => ({ n: c.name, x: c.extends, m: c.methods.length }));
    if (fileSpecs.has(f)) rec.s = [...fileSpecs.get(f)].slice(0, 12);
    return rec;
  });

  const views = {};

  /* ---- L1: system context */
  {
    const nodes = [];
    const used = new Set(model.relations.context.flat());
    const people = model.people.filter((p) => used.has(p.id));
    const ext = model.externals.filter((x) => used.has(x.id));
    const nodeIds = new Set(['system']);
    people.forEach((p, i) => nodes.push({ id: p.id, kind: 'person', name: p.name, tech: 'Person', desc: p.description, x: 40 + i * (900 / people.length) + (900 / people.length - 190) / 2, y: 24, w: 190, h: 96 }));
    const sysY = 300;
    nodes.push({ id: 'system', kind: 'system', name: model.system.name, tech: model.system.tech, desc: model.system.description, x: 370, y: sysY, w: 260, h: 150, drill: 'containers' });
    const left = ext.slice(0, Math.ceil(ext.length / 2));
    const right = ext.slice(left.length);
    const place = (list, x) => list.forEach((e, i) => nodes.push({ id: e.id, kind: 'ext', name: e.name, tech: e.tech, desc: e.description, x, y: 170 + i * 112, w: 210, h: 100 }));
    place(left, 24);
    place(right, 766);
    nodes.forEach((n) => nodeIds.add(n.id));
    const height = Math.max(...nodes.map((n) => n.y + n.h)) + 30;
    views.context = {
      id: 'context', level: 1, kind: 'c4', title: model.system.name, parent: null,
      desc: 'The system and everything around it: the people who use it and the outside systems it exchanges with.',
      w: W, h: height, nodes, edges: model.relations.context.map(([from, to, label]) => ({ from, to, label })),
    };
  }

  /* ---- L2: containers */
  {
    const nodes = [];
    const usedPeople = new Set(model.relations.containers.flat());
    const people = model.people.filter((p) => usedPeople.has(p.id));
    const boxes = model.containers.map((c) => ({
      id: c.id, kind: c.kind === 'db' ? 'db' : 'container', name: c.name, tech: c.tech, desc: c.description,
      path: undefined, drill: null, h: 124,
    }));
    const top = 150;
    const bottom = grid(boxes, { cols: 3, w: 220, h: 124, gap: 30, left: 50, top: top + 30 });
    boxes.forEach((b) => { b.drill = b.id; });
    nodes.push(...boxes);
    people.forEach((p, i) => nodes.push({ id: p.id, kind: 'person', name: p.name, tech: 'Person', desc: '', x: 60 + i * 250, y: 14, w: 200, h: 84 }));
    const extList = model.externals.filter((x) => usedPeople.has(x.id));
    const extNode = { id: 'externals', kind: 'ext', name: 'External systems', tech: `${extList.length} systems`, desc: extList.map((x) => x.name).join(' · '), x: 800, y: top + 30, w: 180, h: 260 };
    nodes.push(extNode);
    const extIds = new Set(extList.map((x) => x.id));
    const edges = [];
    const extLabels = new Map();
    for (const [from, to, label] of model.relations.containers) {
      if (extIds.has(to)) { const k = `${from}`; extLabels.set(k, [...(extLabels.get(k) || []), model.externals.find((x) => x.id === to).name]); continue; }
      edges.push({ from, to, label });
    }
    for (const [from, names] of extLabels) edges.push({ from, to: 'externals', label: clip(names.join(', '), 26) });
    views.containers = {
      id: 'containers', level: 2, kind: 'c4', title: model.system.name, parent: 'context', focus: 'system',
      desc: 'The programs and data stores GuestFlow is made of, and how they talk to each other.',
      boundary: { x: 20, y: top, w: 760, h: bottom - top + 20, label: `${model.system.name} [system]` },
      w: W, h: bottom + 40, nodes, edges,
      externals: extList.map((x) => ({ id: x.id, name: x.name, tech: x.tech, desc: x.description, from: model.relations.containers.filter((r) => r[1] === x.id).map((r) => containerById.get(r[0])?.name || r[0]) })),
    };
  }

  /* ---- per-component facts used by L3 and L4 */
  const compStats = new Map();
  for (const c of model.components) {
    const key = componentKey(c);
    const fs_ = compFiles.get(key);
    const tbl = compTables.get(key) || new Map();
    compStats.set(key, {
      files: fs_.length,
      lines: fs_.reduce((n, f) => n + analysis.files[f].lines, 0),
      routes: fs_.reduce((n, f) => n + analysis.files[f].routes.length, 0),
      tables: tbl.size,
      written: [...tbl.values()].filter((v) => v.w > 0).length,
    });
  }

  /* ---- L3: one view per container */
  for (const cont of model.containers) {
    const comps = model.components.filter((c) => c.container === cont.id);
    if (!comps.length) continue;
    const nodes = comps.map((c) => {
      const key = componentKey(c);
      const st = compStats.get(key);
      return { id: key, kind: 'component', name: c.name, tech: `${plural(st.files, 'file')} · ${st.lines.toLocaleString('en')} lines`, desc: c.description, drill: key, h: 112, w: 210 };
    });
    const hasCore = comps.some((c) => (compTables.get(componentKey(c)) || new Map()).size) && cont.id !== 'control-plane-server';
    const bottom = grid(nodes, { cols: 4, w: 210, h: 112, gap: 24, left: 44, top: 56 });
    const edges = [];
    const inside = new Set(nodes.map((n) => n.id));
    const dep = [...compEdges].map(([k, wgt]) => [...k.split('|'), wgt]).filter(([a, b]) => inside.has(a) && inside.has(b)).sort((x, y) => y[2] - x[2]).slice(0, MAX_EDGES / 2);
    for (const [a, b, wgt] of dep) edges.push({ from: a, to: b, label: String(wgt), weight: wgt });
    let height = bottom + 30;
    if (hasCore) {
      nodes.push({ id: 'db', kind: 'db', name: 'SQLite database', tech: 'tables touched', desc: 'Open the schema of every component', x: (W - 240) / 2, y: bottom + 20, w: 240, h: 110, drill: 'database' });
      for (const c of comps) { const t = compTables.get(componentKey(c)); if (t && t.size) edges.push({ from: componentKey(c), to: 'db', label: plural(t.size, 'table'), db: true }); }
      height = bottom + 170;
    }
    const total = comps.reduce((n, c) => n + compStats.get(componentKey(c)).files, 0);
    views[cont.id] = {
      id: cont.id, level: 3, kind: 'c4', title: cont.name, parent: 'containers', focus: cont.id,
      desc: `${cont.description} ${plural(total, 'analysed file')}.`,
      boundary: { x: 20, y: 14, w: W - 40, h: height - 24, label: `${cont.name} [container: ${cont.tech}]` },
      w: W, h: height, nodes, edges, seqs: [],
    };
  }

  /* ---- L4: modules (or classes) of each component, and its ER diagram */
  for (const c of model.components) {
    const key = componentKey(c);
    const list = compFiles.get(key).slice();
    const score = (f) => (analysis.files[f].importedBy.length * 1000) + analysis.files[f].lines;
    list.sort((a, b) => score(b) - score(a));
    const hasClasses = list.some((f) => analysis.files[f].classes.length);
    const picked = list.slice(0, MAX_MODULES + (hasClasses ? 6 : 0));
    const nodes = [];
    const fileNodes = new Map();
    for (const f of picked) {
      const a = analysis.files[f];
      if (a.classes.length) {
        for (const cl of a.classes) {
          const rows = cl.methods.slice(0, 10).map((m) => clip(`${m.visibility === 'private' ? '-' : m.visibility === 'protected' ? '#' : '+'} ${m.name}()${m.static ? ' ·static' : ''}`, 40));
          if (cl.methods.length > 10) rows.push(`+ ${cl.methods.length - 10} more`);
          const node = { id: `${f}#${cl.name}`, kind: 'class', name: cl.name, tech: `${cl.kind} · ${base(f)} · ${plural(cl.methods.length, 'method')}`, path: f, rows, w: 300, h: rowsHeight(rows), extends: cl.extends };
          nodes.push(node);
          if (!fileNodes.has(f)) fileNodes.set(f, node.id);
        }
      } else {
        const rows = moduleRows(a);
        const node = { id: f, kind: 'module', name: base(f), tech: `${a.lines.toLocaleString('en')} lines · ${plural(a.functions.length, 'function')}${a.importedBy.length ? ` · used by ${a.importedBy.length}` : ''}`, path: f, rows, w: 300, h: rowsHeight(rows) };
        nodes.push(node);
        fileNodes.set(f, f);
      }
    }
    const height = masonry(nodes, { cols: 3, colWidth: 300, gap: 20, left: 30, top: 20 });
    const edges = [];
    const classOwner = new Map();
    nodes.filter((n) => n.kind === 'class').forEach((n) => classOwner.set(n.name, n.id));
    for (const n of nodes.filter((x) => x.extends && classOwner.has(x.extends))) edges.push({ from: n.id, to: classOwner.get(n.extends), label: 'extends', inherit: true });
    for (const f of picked) for (const t of analysis.files[f].resolved) {
      if (!fileNodes.has(t) || t === f) continue;
      if (edges.length >= MAX_EDGES) break;
      edges.push({ from: fileNodes.get(f), to: fileNodes.get(t), label: '' });
    }
    const st = compStats.get(key);
    views[key] = {
      id: key, level: 4, kind: 'modules', title: c.name, parent: c.container, focus: key,
      desc: `${c.description} ${plural(st.files, 'file')}, ${st.lines.toLocaleString('en')} lines${st.routes ? `, ${plural(st.routes, 'route')}` : ''}.`,
      w: W, h: Math.max(height, 300), nodes, edges,
      drawn: picked.length, total: list.length,
      mods: list.map((f) => fileIndex[f]),
      tabs: [], seqs: [],
      classView: hasClasses,
    };

    /* ER diagram: the tables this component touches (rule 1: extracted) */
    const touched = [...(compTables.get(key) || new Map())].map(([idx, v]) => ({ idx, ...v })).sort((a, b) => (b.w - a.w) || (b.r - a.r) || (analysis.tables[a.idx].name < analysis.tables[b.idx].name ? -1 : 1));
    if (touched.length) {
      const chosen = touched.slice(0, MAX_ER_TABLES);
      const chosenIdx = new Set(chosen.map((t) => t.idx));
      const refs = [];
      for (const t of chosen) for (const col of analysis.tables[t.idx].columns) {
        if (!col.fk) continue;
        const idx = tableIndex.get(tableKey(analysis.tables[t.idx].scope, col.fk.table));
        if (idx !== undefined && !chosenIdx.has(idx) && !refs.includes(idx) && refs.length < 6) refs.push(idx);
      }
      const erNodes = [...chosen.map((t) => ({ idx: t.idx, ref: false, usage: t })), ...refs.map((idx) => ({ idx, ref: true }))].map(({ idx, ref, usage }) => {
        const t = analysis.tables[idx];
        const keyCols = t.columns.filter((x) => x.pk || x.fk);
        const other = t.columns.filter((x) => !x.pk && !x.fk);
        const cols = [...keyCols, ...other].slice(0, ref ? 4 : 9);
        const rows = cols.map((x) => clip(`${x.pk ? 'PK' : x.fk ? 'FK' : '  '} ${x.name}${x.fk ? ` → ${x.fk.table}` : x.type ? `  ${x.type.toLowerCase()}` : ''}`, 36));
        if (t.columns.length > cols.length) rows.push(`+ ${t.columns.length - cols.length} columns`);
        return { id: `t:${t.name}`, kind: ref ? 'tableref' : 'table', name: t.name, tech: ref ? 'referenced table' : `${usage.w ? 'writes' : 'reads'}${usage.w && usage.r ? ' + reads' : ''} · ${plural(t.columns.length, 'column')}`, rows, w: 270, h: rowsHeight(rows), tableIdx: idx };
      });
      const erHeight = masonry(erNodes, { cols: 3, colWidth: 270, gap: 30, left: 40, top: 20 });
      const byIdx = new Map(erNodes.map((n) => [n.tableIdx, n.id]));
      const erEdges = [];
      for (const n of erNodes) for (const col of analysis.tables[n.tableIdx].columns) {
        if (!col.fk) continue;
        const to = byIdx.get(tableIndex.get(tableKey(analysis.tables[n.tableIdx].scope, col.fk.table)));
        if (to && to !== n.id) erEdges.push({ from: n.id, to, label: col.name });
      }
      const erId = `${key}/schema`;
      views[erId] = {
        id: erId, level: 4, kind: 'er', title: `${c.name} — schema`, parent: c.container, focus: key,
        desc: `Entity-relationship diagram of the ${plural(touched.length, 'table')} ${c.name} reads or writes${touched.length > chosen.length ? ` (the ${chosen.length} most written are drawn, the rest are listed)` : ''}. Extracted from schema.sql and the migrations; foreign keys are the edges.`,
        w: W, h: erHeight, nodes: erNodes, edges: erEdges,
        tableList: touched.map((t) => ({ t: t.idx, r: t.r, w: t.w })),
      };
      views[key].tabs.push({ view: erId, label: `Schema · ${plural(touched.length, 'table')}` });
    }
  }

  /* ---- database: components that own tables */
  {
    const nodes = [];
    for (const c of model.components) {
      const key = componentKey(c);
      const t = compTables.get(key);
      if (!t || !t.size || c.container === 'control-plane-server') continue;
      const writes = [...t.values()].filter((v) => v.w > 0).length;
      nodes.push({ id: key, kind: 'component', name: c.name, tech: `${containerById.get(c.container).name}`, desc: `${plural(t.size, 'table')} touched, ${writes} written.`, drill: `${key}/schema`, w: 210, h: 100, weight: writes });
    }
    nodes.sort((a, b) => b.weight - a.weight);
    const bottom = grid(nodes, { cols: 4, w: 210, h: 100, gap: 24, left: 44, top: 56 });
    const coreTables = analysis.tables.filter((t) => t.scope === 'core').length;
    views.database = {
      id: 'database', level: 3, kind: 'c4', title: 'SQLite database', parent: 'containers', focus: 'database',
      desc: `${containerById.get('database').description} ${plural(coreTables, 'table')} in all. Each box below is a component and opens the entity-relationship diagram of the tables it touches.`,
      boundary: { x: 20, y: 14, w: W - 40, h: bottom - 14, label: 'SQLite database [container: better-sqlite3] — components and the tables they touch' },
      w: W, h: bottom + 20, nodes, edges: [],
    };
  }

  /* ---- sequences (rule 5) */
  const displayName = (ref) => {
    const found = [...model.people, ...model.externals, ...model.containers].find((x) => x.id === ref);
    if (found) return { name: found.name, tech: found.tech || (model.people.includes(found) ? 'Person' : 'Container'), kind: model.people.includes(found) ? 'person' : model.externals.includes(found) ? 'ext' : 'container' };
    const comp = compByKey.get(ref);
    if (comp) return { name: comp.name, tech: 'Component', kind: 'component' };
    return { name: base(ref), tech: dirOf(ref).split('/').slice(-2).join('/'), kind: 'module', path: ref };
  };
  for (const seq of model.sequences) {
    const lane = 190;
    const width = Math.max(W, 60 + seq.participants.length * lane);
    const parts = seq.participants.map((id, i) => {
      const d = displayName(id);
      return { id, kind: d.kind, name: clip(d.name, 22), fullName: d.name, tech: clip(d.tech, 26), path: d.path, x: 30 + i * lane + (lane - 160) / 2, y: 20, w: 160, h: 62, cx: 30 + i * lane + lane / 2, drill: null };
    });
    const cx = new Map(parts.map((p) => [p.id, p.cx]));
    const messages = seq.steps.map((st, i) => ({
      n: i + 1, from: st.from, to: st.to, x1: cx.get(st.from), x2: cx.get(st.to), y: 130 + i * 56, text: st.text,
      fn: st.fn || null, file: st.fn ? (st.file || (tree.fileSet.has(st.to) ? st.to : null)) : null,
    }));
    const id = `seq/${seq.id}`;
    const homeComp = compByKey.get(seq.home);
    views[id] = {
      id, level: 4, kind: 'sequence', title: seq.title, parent: homeComp ? homeComp.container : 'containers', focus: homeComp ? seq.home : null,
      desc: seq.description, w: width, h: 130 + seq.steps.length * 56 + 20, nodes: parts, messages, lifeTop: 82, edges: [],
      home: seq.home,
    };
  }
  for (const seq of model.sequences) {
    const home = compByKey.get(seq.home);
    for (const v of [views[seq.home], home && views[home.container]]) if (v && v.seqs) v.seqs.push(`seq/${seq.id}`);
  }

  /* ---- specs pages (rule 11) */
  const specRecords = specs.map((s) => ({
    id: s.id, t: s.title, st: s.status || '—',
    r: s.rules,
    c: (specComps.get(s.id) || []).slice(0, 12),
    n: specLinks.has(s.id) ? specLinks.get(s.id).size : 0,
    d: (deadBySpec.get(s.id) || []).slice(0, 8),
  }));
  views.specs = {
    id: 'specs', level: 1, kind: 'speclist', title: 'Specs', parent: 'context', focus: null,
    desc: 'Every spec of the repository, linked to the boxes its §4 Architecture section cites.', w: W, h: 400, nodes: [], edges: [],
  };

  /* ---- the component records the panels read */
  const components = model.components.map((c) => {
    const key = componentKey(c);
    return {
      k: key, n: c.name, c: c.container, d: c.description,
      s: (compSpecs.get(key) || []).slice(0, 80), sn: (compSpecs.get(key) || []).length,
      st: compStats.get(key),
      g: (c.paths || []).slice(0, 12),
    };
  });

  const counts = {
    files: files.length, components: model.components.length, containers: model.containers.length,
    specs: specs.length, tables: analysis.tables.length, sequences: model.sequences.length,
    lines: files.reduce((n, f) => n + analysis.files[f].lines, 0),
  };
  return {
    meta: { ...stamp, counts },
    views,
    files: fileList,
    fileIndex,
    tables: analysis.tables.map((t, i) => ({
      n: t.name, s: t.scope, o: t.definedIn,
      c: t.columns.map((x) => [x.name, x.type, x.pk ? 1 : 0, x.fk ? `${x.fk.table}.${x.fk.column}` : '']),
      f: [...new Set(tableFiles.get(i) || [])].slice(0, 40),
      v: t.scope === 'core' ? viewsByTable.get(t.name) || [] : [],
    })),
    specs: specRecords,
    components,
    sequences: model.sequences.map((s) => ({ id: `seq/${s.id}`, title: s.title, home: s.home })),
  };
}

/* ------------------------------------------------------------------ HTML */

const asScriptJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * One HTML file: style, script and data inlined (rule 6) — nothing is fetched from the network.
 * @param {ReturnType<typeof buildSite>} site
 */
export function renderHtml(site) {
  const css = fs.readFileSync(path.join(TEMPLATE_DIR, 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(TEMPLATE_DIR, 'app.js'), 'utf8');
  const shell = fs.readFileSync(path.join(TEMPLATE_DIR, 'index.html'), 'utf8');
  const { version, date, commit } = site.meta;
  return shell
    .replace('/*__STYLE__*/', () => css)
    .replace('/*__SCRIPT__*/', () => js)
    .replace('__DATA__', () => asScriptJson(site))
    .replace(/__VERSION__/g, () => String(version))
    .replace(/__DATE__/g, () => String(date))
    .replace(/__COMMIT__/g, () => String(commit || ''));
}
