(() => {
'use strict';
/* Client of the architecture site (specs/tech/architecture-docs-site.md rules 6, 11, 12). It only draws what the build
   computed: every box, edge and coordinate comes from the embedded data. No network access. */
const NS = 'http://www.w3.org/2000/svg';
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DATA = JSON.parse(document.getElementById('data').textContent);
const V = DATA.views;
const FILES = DATA.files;
const TABLES = DATA.tables;
const SPECS = new Map(DATA.specs.map((s) => [s.id, s]));
const COMPS = new Map(DATA.components.map((c) => [c.k, c]));
const FILE_AT = new Map(FILES.map((f, i) => [f.p, i]));
const TABLE_AT = new Map(TABLES.map((t, i) => [t.n + '|' + t.s, i]));
const $ = (id) => document.getElementById(id);
const svg = $('svg');
const KIND = { person: 'Person', system: 'System', container: 'Container', db: 'Database', component: 'Component', ext: 'External system', module: 'Module', class: 'Class', table: 'Table', tableref: 'Referenced table' };
const FILL = { person: 'var(--person)', system: 'var(--system)', container: 'var(--container)', db: 'var(--container)', component: 'var(--component)', ext: 'var(--ext)' };
const LVL = { 1: 'L1 · Context', 2: 'L2 · Containers', 3: 'L3 · Components', 4: 'L4 · Code' };

const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const k in (attrs || {})) { if (k === 'class') e.className = attrs[k]; else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]); else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]); } for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid))); return e; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const base = (p) => p.slice(p.lastIndexOf('/') + 1);

function wrap(text, max) {
  const words = String(text || '').split(' '); const lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur); return lines;
}
function clipLine(a, b) {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
  const dx = bx - ax, dy = by - ay;
  const f = (n) => { const tx = dx ? (n.w / 2 + 4) / Math.abs(dx) : Infinity, ty = dy ? (n.h / 2 + 4) / Math.abs(dy) : Infinity; return Math.min(tx, ty); };
  const ta = f(a), tb = f(b);
  return [ax + dx * ta, ay + dy * ta, bx - dx * tb, by - dy * tb];
}

/* ---------- views ---------- */
function viewOf(id) {
  if (V[id]) return V[id];
  if (id.startsWith('spec/') && SPECS.has(id.slice(5))) {
    const s = SPECS.get(id.slice(5));
    return { id, level: 4, kind: 'spec', title: s.t, parent: 'specs', w: 1000, h: 400, nodes: [], edges: [] };
  }
  return null;
}
const isPage = (v) => v.kind === 'spec' || v.kind === 'speclist';
function chain(id) { const c = []; let v = viewOf(id); while (v) { c.unshift(v.id); v = v.parent ? viewOf(v.parent) : null; } return c; }

let cur = null, sel = null, busy = false, token = 0;

/* ---------- hash ---------- */
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  let id = ''; try { id = decodeURIComponent(p || ''); } catch (e) { id = ''; }
  let s = null; if (q) { const m = q.match(/(?:^|&)sel=([^&]*)/); if (m) { try { s = decodeURIComponent(m[1]); } catch (e) { s = null; } } }
  if (!id) id = 'context';
  return { id: viewOf(id) ? id : 'context', sel: s };
}
const hashFor = (id, s) => '#/' + (id === 'context' ? '' : encodeURI(id)) + (s ? '?sel=' + encodeURIComponent(s) : '');
function go(id, s) { const next = hashFor(id, s); if (location.hash === next || (next === '#/' && !location.hash)) onHash(); else location.hash = next; }

/* ---------- drawing ---------- */
function drawView(v) {
  svg.textContent = '';
  svg.setAttribute('viewBox', '0 0 ' + v.w + ' ' + v.h);
  svg.style.setProperty('--vbw', v.w);
  svg.setAttribute('aria-label', (LVL[v.level] || '') + ' — ' + v.title);
  const defs = el('defs', {}, svg);
  const m = el('marker', { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--muted)' }, m);
  const mi = el('marker', { id: 'inh', viewBox: '0 0 12 12', refX: 11, refY: 6, markerWidth: 12, markerHeight: 12, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
  el('path', { d: 'M1,1 L11,6 L1,11 z', fill: 'var(--card)', stroke: 'var(--muted)', 'stroke-width': 1.2 }, mi);
  if (v.boundary) {
    const b = v.boundary;
    el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 16, fill: 'none', stroke: 'var(--muted)', 'stroke-dasharray': '6 6', 'stroke-width': 1.2 }, svg);
    const t = el('text', { x: b.x + 14, y: b.y + b.h - 12, 'font-size': 12, 'font-weight': 600, fill: 'var(--muted)' }, svg); t.textContent = b.label;
  }
  if (v.kind === 'sequence') return drawSequence(v);
  const byId = Object.fromEntries(v.nodes.map((n) => [n.id, n]));
  const eg = el('g', {}, svg);
  for (const e of v.edges) {
    const a = byId[e.from], b = byId[e.to]; if (!a || !b) continue;
    const [x1, y1, x2, y2] = clipLine(a, b);
    const g = el('g', { class: 'edge' + (e.db ? ' dashed' : ''), 'data-from': e.from, 'data-to': e.to }, eg);
    el('line', { x1, y1, x2, y2, 'marker-end': e.inherit ? 'url(#inh)' : 'url(#arr)' }, g);
    const label = e.label;
    if (label && Math.hypot(x2 - x1, y2 - y1) > label.length * 6.1 + 16) {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, w = label.length * 6.1 + 10;
      el('rect', { x: mx - w / 2, y: my - 9, width: w, height: 17, rx: 4 }, g);
      const tx = el('text', { x: mx, y: my + 4, 'text-anchor': 'middle' }, g); tx.textContent = label;
    }
  }
  for (const n of v.nodes) drawNode(n, v);
  markSelection();
}

function drawNode(n, v) {
  const g = el('g', { class: 'node' + (n.drill ? ' drill' : ' pick'), transform: 'translate(' + n.x + ',' + n.y + ')', tabindex: 0, role: 'button',
    'aria-label': (KIND[n.kind] || n.kind) + ' ' + n.name + (n.drill ? ', open the next level' : ''), 'data-id': n.id }, svg);
  const tall = n.rows && (n.kind === 'module' || n.kind === 'class' || n.kind === 'table' || n.kind === 'tableref');
  if (tall) {
    const c = n.kind === 'table' || n.kind === 'tableref' ? 'var(--table)' : 'var(--module)';
    el('rect', { class: 'box', width: n.w, height: n.h, rx: 10, fill: 'var(--card)', stroke: c, 'stroke-width': 1.6, 'stroke-dasharray': n.kind === 'tableref' ? '5 4' : null }, g);
    el('rect', { width: n.w, height: 44, rx: 10, fill: c, opacity: 0.12 }, g);
    const st = el('text', { x: 12, y: 17, 'font-size': 10.5, fill: c, 'font-weight': 600 }, g); st.textContent = '«' + (n.kind === 'tableref' ? 'table' : n.kind) + '»';
    const t = el('text', { x: 12, y: 34, 'font-size': 13.5, 'font-weight': 700, fill: 'var(--ink)' }, g); t.textContent = n.name;
    el('line', { x1: 0, y1: 44, x2: n.w, y2: 44, stroke: c, 'stroke-width': 1, opacity: 0.5 }, g);
    const s = el('text', { x: 12, y: 60, 'font-size': 10.5, fill: 'var(--muted)' }, g); s.textContent = n.tech;
    n.rows.forEach((r, i) => { const tx = el('text', { x: 12, y: 80 + i * 17, 'font-size': 11.5, fill: r.startsWith('—') || r.startsWith('+') ? 'var(--muted)' : 'var(--ink)', 'font-family': 'ui-monospace,Menlo,monospace' }, g); tx.textContent = r; });
  } else {
    const fill = FILL[n.kind] || 'var(--component)', ink = n.kind === 'component' ? 'var(--component-ink)' : '#fff';
    if (n.kind === 'db') {
      const w = n.w, hh = n.h, ry = 12;
      el('path', { class: 'box', d: 'M0,' + ry + ' a' + w / 2 + ',' + ry + ' 0 0,0 ' + w + ',0 v' + (hh - 2 * ry) + ' a' + w / 2 + ',' + ry + ' 0 0,1 -' + w + ',0 z M0,' + ry + ' a' + w / 2 + ',' + ry + ' 0 0,1 ' + w + ',0', fill, stroke: 'rgba(0,0,0,.15)', 'stroke-width': 1 }, g);
    } else if (n.kind === 'person') {
      el('rect', { class: 'box', width: n.w, height: n.h, rx: n.h / 2.4, fill, stroke: 'rgba(0,0,0,.15)', 'stroke-width': 1 }, g);
    } else {
      el('rect', { class: 'box', width: n.w, height: n.h, rx: 12, fill, stroke: n.kind === 'component' ? 'var(--container)' : 'rgba(0,0,0,.15)', 'stroke-width': 1 }, g);
    }
    const top = n.kind === 'db' ? 46 : 26;
    const lines = wrap(n.name, Math.floor(n.w / 8.6));
    lines.slice(0, 2).forEach((l, i) => { const t = el('text', { x: n.w / 2, y: top + i * 17, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: ink }, g); t.textContent = l; });
    const off = (Math.min(lines.length, 2) - 1) * 17;
    if (n.tech) { const tt = el('text', { x: n.w / 2, y: top + 17 + off, 'text-anchor': 'middle', 'font-size': 11, fill: ink, opacity: 0.8 }, g); tt.textContent = '[' + n.tech + ']'; }
    if (n.desc) {
      const all = wrap(n.desc, Math.floor((n.w - 14) / 6.3));
      const room = Math.max(1, Math.floor((n.h - top - off - 26) / 14));
      const shown = all.slice(0, room);
      if (all.length > room) shown[room - 1] = shown[room - 1].replace(/\s*\S{0,3}$/, '') + '…';
      shown.forEach((l, i) => { const d = el('text', { x: n.w / 2, y: top + 36 + off + i * 14, 'text-anchor': 'middle', 'font-size': 11.5, fill: ink, opacity: 0.92 }, g); d.textContent = l; });
    }
    if (n.drill) { const k = el('text', { x: n.w - 16, y: 18, 'text-anchor': 'middle', 'font-size': 14, fill: ink, 'font-weight': 700 }, g); k.textContent = '⤓'; }
  }
  const act = () => { if (n.drill) { go(n.drill); } else setSel(n.id); };
  g.addEventListener('click', act);
  g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
  g.addEventListener('mouseenter', () => hot(n.id));
  g.addEventListener('mouseleave', () => hot(sel));
}

function drawSequence(v) {
  const eg = el('g', {}, svg);
  for (const p of v.nodes) el('line', { class: 'life', x1: p.cx, y1: v.lifeTop, x2: p.cx, y2: v.h - 10 }, eg);
  for (const p of v.nodes) {
    const g = el('g', { class: 'node pick', transform: 'translate(' + p.x + ',' + p.y + ')', tabindex: 0, role: 'button', 'aria-label': (KIND[p.kind] || 'Participant') + ' ' + (p.fullName || p.name), 'data-id': p.id }, svg);
    const fill = p.kind === 'person' ? 'var(--person)' : p.kind === 'ext' ? 'var(--ext)' : p.kind === 'container' ? 'var(--container)' : p.kind === 'component' ? 'var(--component)' : 'var(--card)';
    const ink = p.kind === 'component' ? 'var(--component-ink)' : p.kind === 'module' ? 'var(--ink)' : '#fff';
    el('rect', { class: 'box', width: p.w, height: p.h, rx: 10, fill, stroke: p.kind === 'module' ? 'var(--module)' : 'rgba(0,0,0,.15)', 'stroke-width': p.kind === 'module' ? 1.6 : 1 }, g);
    const t = el('text', { x: p.w / 2, y: 26, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: ink }, g); t.textContent = p.name;
    const s = el('text', { x: p.w / 2, y: 44, 'text-anchor': 'middle', 'font-size': 10.5, fill: ink, opacity: 0.8 }, g); s.textContent = p.tech;
    g.addEventListener('click', () => setSel(p.id));
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(p.id); } });
  }
  for (const m of v.messages) {
    const g = el('g', { class: 'msg', tabindex: 0, role: 'button', 'aria-label': 'Message ' + m.n + ': ' + m.text, 'data-id': 'm' + m.n }, svg);
    const dir = m.x2 >= m.x1 ? 1 : -1;
    el('rect', { x: Math.min(m.x1, m.x2), y: m.y - 30, width: Math.abs(m.x2 - m.x1), height: 40, fill: 'transparent' }, g);
    el('line', { x1: m.x1, y1: m.y, x2: m.x2 - dir * 4, y2: m.y, 'marker-end': 'url(#arr)' }, g);
    el('circle', { cx: m.x1 + dir * 14, cy: m.y - 12, r: 9 }, g);
    const nn = el('text', { class: 'num', x: m.x1 + dir * 14, y: m.y - 8, 'text-anchor': 'middle' }, g); nn.textContent = m.n;
    const room = Math.abs(m.x2 - m.x1) - 40;
    const lbl = el('text', { class: 'lbl', x: Math.min(m.x1, m.x2) + 30, y: m.y - 14 }, g);
    const maxc = Math.max(56, Math.floor(Math.max(room, 150) / 6.4));
    lbl.textContent = m.text.length > maxc ? m.text.slice(0, maxc - 1) + '…' : m.text;
    if (m.fn) { const f = el('text', { class: 'fn', x: Math.min(m.x1, m.x2) + 30, y: m.y + 18 }, g); f.textContent = m.fn + '()'; }
    g.addEventListener('click', () => setSel('m' + m.n));
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel('m' + m.n); } });
  }
  markSelection();
}

function hot(id) {
  svg.querySelectorAll('.edge').forEach((e) => e.classList.toggle('hot', !!id && (e.dataset.from === id || e.dataset.to === id)));
}
function markSelection() {
  svg.querySelectorAll('.node,.msg').forEach((n) => n.classList.toggle('sel', n.dataset.id === sel));
  hot(sel);
}

/* ---------- selection ---------- */
function setSel(id) {
  sel = sel === id ? null : id;
  history.replaceState(null, '', hashFor(cur, sel));
  markSelection(); renderPanel();
}

/* ---------- transitions ---------- */
const rectOf = (n, v) => { const pad = 34, w = n.w + pad * 2, hh = w * (v.h / v.w); return [n.x - pad, n.y + n.h / 2 - hh / 2, w, hh]; };
function animateVB(from, to, ms, live) {
  return new Promise((res) => {
    if (reduce) { svg.setAttribute('viewBox', to.join(' ')); return res(); }
    const t0 = performance.now(); const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => { if (live && !live()) return res(); const p = Math.min(1, (now - t0) / ms), k = ease(p);
      svg.setAttribute('viewBox', from.map((f, i) => f + (to[i] - f) * k).join(' '));
      p < 1 ? requestAnimationFrame(step) : res(); };
    requestAnimationFrame(step);
  });
}
const full = (v) => [0, 0, v.w, v.h];

async function show(id, s) {
  const mine = ++token;
  const next = viewOf(id);
  const prev = cur ? viewOf(cur) : null;
  const live = () => mine === token;
  if (prev && !isPage(prev) && !isPage(next) && prev.id !== next.id && !busy) {
    busy = true;
    try {
      if (next.parent === prev.id) {
        const n = prev.nodes.find((x) => x.drill === next.id);
        if (n) { await animateVB(full(prev), rectOf(n, prev), 340, live); if (!live()) return; }
        svg.classList.add('fading'); await wait(reduce ? 0 : 140); if (!live()) return;
        commit(next, s); svg.classList.remove('fading');
        return;
      }
      if (prev.parent === next.id) {
        svg.classList.add('fading'); await wait(reduce ? 0 : 140); if (!live()) return;
        commit(next, s || prev.focus);
        const n = next.nodes.find((x) => x.id === prev.focus);
        if (n) svg.setAttribute('viewBox', rectOf(n, next).join(' '));
        svg.classList.remove('fading');
        if (n) await animateVB(rectOf(n, next), full(next), 340, live);
        return;
      }
      svg.classList.add('fading'); await wait(reduce ? 0 : 140); if (!live()) return;
      commit(next, s); svg.classList.remove('fading');
    } finally { busy = false; }
    return;
  }
  commit(next, s);
}

function commit(v, s) {
  cur = v.id; sel = s || null;
  $('stage').hidden = isPage(v); $('page').hidden = !isPage(v);
  $('explorer').classList.toggle('wide', isPage(v));
  if (isPage(v)) renderPage(v); else { drawView(v); svg.setAttribute('viewBox', full(v).join(' ')); }
  renderChrome(v); renderPanel();
  document.title = (v.id === 'context' ? 'System context' : v.title) + ' — GuestFlow architecture';
  if (location.hash !== hashFor(cur, sel) && !(location.hash === '' && cur === 'context' && !sel)) history.replaceState(null, '', hashFor(cur, sel));
}

function onHash() { const p = parseHash(); if (p.id === cur && !busy) { if (p.sel !== sel) { sel = p.sel; markSelection(); renderPanel(); } return; } show(p.id, p.sel); }
addEventListener('hashchange', onHash);

/* ---------- chrome ---------- */
function renderChrome(v) {
  const path = chain(v.id);
  const nav = $('levelsNav'); nav.textContent = '';
  const real = path.map(viewOf).filter((x) => !isPage(x));
  [1, 2, 3, 4].forEach((l) => {
    const target = real.find((x) => x.level === l);
    const b = h('button', { class: 'lvl', type: 'button', 'aria-current': String(!!target && target.id === v.id), disabled: target ? null : '' }, LVL[l]);
    if (target) b.addEventListener('click', () => go(target.id));
    nav.appendChild(b);
  });
  const cr = $('crumbs'); cr.textContent = '';
  path.forEach((id, i) => {
    if (i) cr.append(h('span', { class: 'sep' }, '›'));
    const t = viewOf(id); const label = id === 'context' ? 'GuestFlow' : id === 'containers' ? 'Containers' : t.title;
    if (id === v.id) cr.append(h('b', null, label)); else cr.append(h('button', { type: 'button', onclick: () => go(id) }, label));
  });
  const tabs = $('tabs'); tabs.textContent = '';
  let list = [];
  if (v.kind === 'modules') list = [{ view: v.id, label: 'Modules · ' + v.total }, ...v.tabs];
  else if (v.kind === 'er') { const m = V[v.focus]; list = [{ view: v.focus, label: 'Modules · ' + m.total }, { view: v.id, label: 'Schema' }]; }
  for (const t of list) tabs.append(h('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': String(t.view === v.id), onclick: () => go(t.view) }, t.label));
  const lg = $('legend'); lg.textContent = '';
  const items = v.kind === 'sequence' ? [['var(--person)', 'Person'], ['var(--container)', 'Container'], ['var(--ext)', 'External'], ['var(--card);box-shadow:inset 0 0 0 2px var(--module)', 'Module / file']]
    : v.kind === 'modules' ? [['var(--card);box-shadow:inset 0 0 0 2px var(--module)', v.classView ? 'Module / class' : 'Module']]
    : v.kind === 'er' ? [['var(--card);box-shadow:inset 0 0 0 2px var(--table)', 'Table']]
    : [['var(--person)', 'Person'], ['var(--system)', 'System'], ['var(--container)', 'Container'], ['var(--component);box-shadow:inset 0 0 0 1px var(--container)', 'Component'], ['var(--ext)', 'External']];
  for (const [bg, label] of items) lg.append(h('span', null, h('i', { style: 'background:' + bg }), label));
  lg.append(h('span', null, v.kind === 'sequence' ? 'Click a message or a participant for details' : v.nodes.some((n) => n.drill) ? '⤓ click to go down a level' : 'Click a box for details'));
}

/* ---------- panel ---------- */
function specList(ids, total, title) {
  if (!ids.length) return null;
  const row = (id) => { const s = SPECS.get(id); if (!s) return null; return h('li', null, h('span', { class: 'tag' + (s.st === 'Implemented' ? ' ok' : s.st === 'Draft' || s.st === 'Superseded' ? ' warn' : '') }, s.st), h('span', null, h('a', { href: '#/spec/' + s.id }, s.t), h('br'), h('code', null, 'specs/' + s.id + '.md'))); };
  const head = ids.slice(0, 8).map(row);
  const more = ids.slice(8).map(row);
  return h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, (title || 'Linked specs') + ' · ' + total), h('ul', { class: 'specs' }, head),
    more.length ? h('details', null, h('summary', null, 'Show ' + more.length + ' more' + (total > ids.length ? ' (' + (total - ids.length) + ' not listed)' : '')), h('ul', { class: 'specs' }, more)) : null);
}
const goModule = (path) => { const f = FILES[FILE_AT.get(path)]; if (f) go(f.c, path); };
const compName = (k) => (COMPS.get(k) ? COMPS.get(k).n : k);

function fileCard(idx) {
  const f = FILES[idx];
  const c = COMPS.get(f.c);
  const exp = (f.e || []);
  const body = [h('div', { class: 'eyebrow' }, 'Module'), h('h3', null, base(f.p)), h('p', { class: 'kv' }, h('b', { class: 'mono' }, f.p)),
    h('p', { class: 'kv' }, f.l.toLocaleString('en') + ' lines' + (f.f ? ' · ' + plural(f.f, 'function') : '') + (f.b ? ' · used by ' + f.b : '')),
    h('p', { class: 'kv' }, 'Component: ', h('a', { href: hashFor(f.c) }, c ? c.n : f.c))];
  if (f.r && f.r.length) body.push(h('details', { open: f.r.length <= 8 ? '' : null }, h('summary', null, plural(f.r.length, 'route')), h('ul', { class: 'mods' }, f.r.map((r) => h('li', null, h('code', null, r))))));
  if (exp.length) body.push(h('details', { open: '' }, h('summary', null, plural(exp.length, 'export')), h('p', { class: 'kv' }, exp.slice(0, 14).map((e) => e + '()').join('  '), exp.length > 14 ? h('span', null, '  + ' + (exp.length - 14) + ' more') : null),
    exp.length > 14 ? h('details', null, h('summary', null, 'All exports'), h('p', { class: 'kv' }, exp.join('  '))) : null));
  const tbl = [...(f.tw || []).map((t) => '✎ ' + t), ...(f.tr || []).map((t) => '⌕ ' + t)];
  if (tbl.length) body.push(h('details', null, h('summary', null, 'Tables · ' + (f.tw || []).length + ' written, ' + (f.tr || []).length + ' read'), h('p', { class: 'kv' }, tbl.join('   '))));
  if (f.i && f.i.length) body.push(h('details', null, h('summary', null, 'Imports · ' + f.i.length), h('ul', { class: 'mods' }, f.i.slice(0, 40).map((i) => h('li', null, h('button', { type: 'button', onclick: () => goModule(FILES[i].p) }, base(FILES[i].p)), h('small', null, compName(FILES[i].c)))))));
  return h('div', { class: 'card' }, body);
}
function tableCard(name) {
  let idx = -1; TABLES.forEach((t, i) => { if (idx < 0 && t.n === name) idx = i; });
  if (idx < 0) return null;
  const t = TABLES[idx];
  return h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Table · ' + (t.s === 'core' ? 'main database' : t.s)), h('h3', null, t.n),
    h('p', { class: 'kv' }, 'Defined in ', h('b', { class: 'mono' }, t.o || '—')), h('p', { class: 'kv' }, plural(t.c.length, 'column')),
    h('ul', { class: 'mods' }, t.c.map((c) => h('li', null, h('code', null, (c[2] ? 'PK ' : c[3] ? 'FK ' : '   ') + c[0]), h('small', null, c[3] ? '→ ' + c[3] : (c[1] || '').toLowerCase())))),
    ...t.v.map((v) => h('details', null, h('summary', null, 'Read view ' + v.n + ' · ' + compName(v.o) + ' · ' + plural(v.c.length, 'column') + ' · ' + plural(v.r.length, 'reader')), h('p', { class: 'kv' }, h('code', null, v.c.join(', '))), h('ul', { class: 'mods' }, v.r.slice(0, 30).map((i) => h('li', null, h('button', { type: 'button', onclick: () => goModule(FILES[i].p) }, base(FILES[i].p)), h('small', null, compName(FILES[i].c))))))),
    t.f.length ? h('details', null, h('summary', null, 'Touched by ' + t.f.length + ' module' + (t.f.length === 1 ? '' : 's')), h('ul', { class: 'mods' }, t.f.slice(0, 30).map((i) => h('li', null, h('button', { type: 'button', onclick: () => goModule(FILES[i].p) }, base(FILES[i].p)), h('small', null, compName(FILES[i].c)))))) : null);
}
function componentCard(c, v) {
  const st = c.st;
  const cards = [h('div', { class: 'eyebrow' }, 'Component'), h('h3', null, c.n), h('p', { style: 'font-size:14px' }, c.d),
    h('p', { class: 'kv' }, plural(st.files, 'file') + ' · ' + st.lines.toLocaleString('en') + ' lines' + (st.routes ? ' · ' + plural(st.routes, 'route') : '') + (st.tables ? ' · ' + plural(st.tables, 'table') : '')),
    c.g.length ? h('p', { class: 'kv' }, 'Code: ', c.g.slice(0, 3).map((g, i) => [i ? ', ' : '', h('b', { class: 'mono' }, g)])) : null,
    h('div', { class: 'chips' }, h('button', { class: 'btn', type: 'button', onclick: () => go(c.k) }, 'Open the code'), V[c.k + '/schema'] ? h('button', { class: 'btn ghost', type: 'button', onclick: () => go(c.k + '/schema') }, 'Schema') : null)];
  return h('div', { class: 'card' }, cards);
}
function simpleCard(n, v) {
  return h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, KIND[n.kind] || n.kind), h('h3', null, n.fullName || n.name), n.tech ? h('p', { class: 'kv' }, n.tech) : null,
    n.path ? h('p', { class: 'kv' }, 'Code: ', h('b', { class: 'mono' }, n.path)) : null, n.desc ? h('p', { style: 'font-size:14px' }, n.desc) : null,
    n.drill ? h('button', { class: 'btn', type: 'button', onclick: () => go(n.drill) }, 'Open level ' + (v.level + 1)) : null);
}

function renderPanel() {
  const v = viewOf(cur); const p = $('panel'); p.textContent = '';
  if (isPage(v)) return;
  if (sel) {
    if (v.kind === 'sequence' && /^m\d+$/.test(sel)) {
      const m = v.messages[+sel.slice(1) - 1];
      if (m) {
        const fromN = v.nodes.find((n) => n.id === m.from), toN = v.nodes.find((n) => n.id === m.to);
        p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Message ' + m.n), h('h3', null, m.text), h('p', { class: 'kv' }, (fromN ? fromN.fullName : m.from) + ' → ' + (toN ? toN.fullName : m.to)),
          m.fn ? h('p', { class: 'kv' }, h('b', { class: 'mono' }, m.fn + '()'), ' in ', h('b', { class: 'mono' }, m.file)) : null,
          m.file && FILE_AT.has(m.file) ? h('button', { class: 'btn ghost', type: 'button', onclick: () => goModule(m.file) }, 'Show the module') : null));
      }
    } else if (sel.startsWith('t:')) { const c = tableCard(sel.slice(2)); if (c) p.append(c); }
    else if (FILE_AT.has(sel)) p.append(fileCard(FILE_AT.get(sel)));
    else {
      const n = v.nodes.find((x) => x.id === sel);
      if (n) {
        if (n.kind === 'table' || n.kind === 'tableref') p.append(tableCard(n.name) || simpleCard(n, v));
        else if ((n.kind === 'module' || n.kind === 'class') && FILE_AT.has(n.path)) p.append(fileCard(FILE_AT.get(n.path)));
        else if (n.kind === 'component' && COMPS.has(n.id)) { const c = COMPS.get(n.id); p.append(componentCard(c, v)); const sc = specList(c.s, c.sn); if (sc) p.append(sc); }
        else if (n.kind === 'module' && n.path) p.append(simpleCard(n, v), h('button', { class: 'btn ghost', type: 'button', onclick: () => goModule(n.path) }, 'Show the module'));
        else if (n.id === 'externals' && v.externals) p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'External systems'), h('ul', { class: 'specs' }, v.externals.map((x) => h('li', null, h('span', null, h('b', null, x.name), ' — ', x.tech, h('br'), x.desc, h('br'), h('span', { class: 'note' }, 'Used by: ' + (x.from.join(', ') || '—'))))))));
        else p.append(simpleCard(n, v));
      }
    }
  }
  const comp = COMPS.get(v.id);
  const specsHere = comp ? specList(comp.s, comp.sn) : null;
  const head = h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, LVL[v.level] + (v.kind === 'er' ? ' · schema' : v.kind === 'sequence' ? ' · sequence' : '')), h('h3', null, v.level === 1 ? 'System context' : v.title),
    h('p', { style: 'font-size:14px' }, v.desc),
    comp && comp.g.length ? h('p', { class: 'kv' }, 'Code: ', comp.g.slice(0, 4).map((g, i) => [i ? ', ' : '', h('b', { class: 'mono' }, g)])) : null,
    h('p', { class: 'note' }, 'Generated from the code at v' + DATA.meta.version + ' · ' + DATA.meta.date));
  p.append(head);
  if (v.kind === 'modules') {
    if (v.total > v.drawn) p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'All modules · ' + v.total), h('p', { class: 'note' }, 'The ' + v.drawn + ' most used are drawn; the rest are listed here.'),
      h('ul', { class: 'mods' }, v.mods.map((i) => h('li', null, h('button', { type: 'button', onclick: () => setSelPath(FILES[i].p) }, base(FILES[i].p)), h('small', null, FILES[i].l + ' lines'))))));
  }
  if (v.kind === 'er' && v.tableList.length > v.nodes.length) p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Tables touched · ' + v.tableList.length),
    h('ul', { class: 'mods' }, v.tableList.map((t) => h('li', null, h('button', { type: 'button', onclick: () => setSelPath('t:' + TABLES[t.t].n) }, TABLES[t.t].n), h('small', null, (t.w ? 'writes ' : '') + (t.r ? 'reads' : '')))))));
  const seqIds = v.seqs || [];
  if (seqIds.length) p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Sequences'), h('ul', { class: 'specs' }, seqIds.map((id) => h('li', null, h('a', { href: hashFor(id) }, V[id].title))))));
  if (v.kind === 'sequence') { const hc = COMPS.get(v.home); if (hc) p.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Home component'), h('p', null, h('a', { href: hashFor(hc.k) }, hc.n)))); }
  if (specsHere && !(sel && COMPS.has(sel))) p.append(specsHere);
}
function setSelPath(id) { sel = id; history.replaceState(null, '', hashFor(cur, sel)); markSelection(); renderPanel(); $('panel').scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); }

/* ---------- pages: spec, spec list ---------- */
function statusTag(s) { return h('span', { class: 'tag' + (s === 'Implemented' ? ' ok' : s === 'Draft' || s === 'Superseded' ? ' warn' : '') }, s); }
function renderPage(v) {
  const page = $('page'); page.textContent = '';
  if (v.kind === 'spec') {
    const s = SPECS.get(v.id.slice(5));
    page.append(h('div', { class: 'eyebrow' }, 'Spec'), h('h1', null, s.t), h('p', null, statusTag(s.st), ' ', h('code', null, 'specs/' + s.id + '.md')));
    if (s.d.length) page.append(h('div', { class: 'warnbox' }, h('b', null, s.d.some((d) => d.blocking) ? 'Dead paths in §4: ' : 'Paths cited in §4 that match nothing: '), s.d.map((d, i) => [i ? ', ' : '', h('code', null, d.token)])));
    page.append(h('h2', null, 'Rules · ' + s.r.length));
    page.append(s.r.length ? h('ol', { class: 'rules' }, s.r.map((r) => h('li', null, h('b', null, r.id), h('span', null, r.text)))) : h('p', { class: 'note' }, 'This spec has no numbered functional rules.'));
    page.append(h('h2', null, 'Boxes it touches · ' + s.c.length));
    page.append(s.c.length ? h('ul', { class: 'speclist' }, s.c.map((k) => h('li', null, h('a', { href: hashFor(k) }, compName(k)), h('small', null, (COMPS.get(k) ? V[COMPS.get(k).c] ? V[COMPS.get(k).c].title : '' : ''))))) : h('p', { class: 'note' }, 'No analysed file is cited in §4 of this spec, so it is linked to no box.'));
    page.append(h('p', { class: 'note' }, s.n + ' analysed file(s) linked through the paths cited in §4 and the domain INDEX.'));
  } else {
    page.append(h('div', { class: 'eyebrow' }, 'Specs'), h('h1', null, 'All specs · ' + DATA.specs.length), h('p', { class: 'note' }, 'Linked to boxes by the paths their §4 Architecture section cites.'));
    const statuses = [...new Set(DATA.specs.map((s) => s.st))].sort();
    let status = '', text = '';
    const list = h('ul', { class: 'speclist' });
    const chips = h('div', { class: 'chips' });
    const input = h('input', { type: 'search', placeholder: 'Filter by title or name', 'aria-label': 'Filter specs' });
    const draw = () => {
      list.textContent = '';
      const q = norm(text);
      DATA.specs.filter((s) => (!status || s.st === status) && (!q || norm(s.t + ' ' + s.id).includes(q))).slice(0, 400).forEach((s) => list.append(h('li', null, statusTag(s.st), h('span', null, h('a', { href: '#/spec/' + s.id }, s.t), ' ', h('small', null, s.id)))));
      chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === status)));
    };
    for (const st of ['', ...statuses]) chips.append(h('button', { class: 'chip', type: 'button', 'data-s': st, onclick: () => { status = st; draw(); } }, st || 'All'));
    input.addEventListener('input', () => { text = input.value; draw(); });
    page.append(h('div', { class: 'finder' }, input), chips, list); draw();
  }
}

/* ---------- search (⌘K) ---------- */
let INDEX = null;
function buildIndex() {
  const rows = [];
  const add = (label, sub, view, s, spec) => rows.push({ label, sub, view, s, key: norm(label + ' ' + sub) });
  for (const [vid, v] of Object.entries(V)) {
    if (v.kind === 'sequence') { add(v.title, 'sequence', vid, null); continue; }
    if (isPage(v)) continue;
    for (const n of v.nodes) if (n.kind !== 'module' && n.kind !== 'class' && n.kind !== 'table' && n.kind !== 'tableref') add(n.name, LVL[v.level] + ' · ' + (KIND[n.kind] || n.kind), vid, n.drill ? null : n.id);
  }
  for (const c of COMPS.values()) add(c.n, 'component · ' + (V[c.c] ? V[c.c].title : c.c), c.k, null);
  FILES.forEach((f) => {
    add(base(f.p), 'module · ' + compName(f.c), f.c, f.p);
    (f.e || []).forEach((e) => { if (e !== 'default' && e !== 'router') add(e + '()', 'function · ' + base(f.p), f.c, f.p); });
    if (f.k) f.k.forEach((k) => add(k.n, 'class · ' + base(f.p), f.c, f.p));
  });
  TABLES.forEach((t) => { const f = t.f.length ? FILES[t.f[0]] : null; const sv = f && V[f.c + '/schema'] ? f.c + '/schema' : null; add(t.n, 'table', sv || 'database', sv ? 't:' + t.n : null); });
  DATA.specs.forEach((s) => add(s.t, 'spec · ' + s.st, 'spec/' + s.id, null));
  return rows;
}
const q = $('q'), results = $('results');
let hits = [], hi = 0;
function showResults() {
  if (!INDEX) INDEX = buildIndex();
  const s = norm(q.value.trim());
  const pre = [], sub = [];
  if (s) for (const r of INDEX) { const i = r.key.indexOf(s); if (i === 0) pre.push(r); else if (i > 0) sub.push(r); if (pre.length >= 14) break; }
  hits = pre.concat(sub).slice(0, 14); hi = 0;
  results.textContent = '';
  if (hits.length) hits.forEach((r, i) => results.append(h('button', { type: 'button', role: 'option', class: i === 0 ? 'active' : '', 'data-i': i }, r.label, h('small', null, r.sub))));
  else if (s) results.append(h('button', { type: 'button', disabled: '' }, 'No result', h('small', null, 'try « reservations » or « Qonto »')));
  results.classList.toggle('open', !!s); q.setAttribute('aria-expanded', String(!!s));
}
function jump(r) { results.classList.remove('open'); q.value = ''; q.blur(); go(r.view, r.s); }
q.addEventListener('input', showResults);
q.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!hits.length) return; hi = (hi + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; [...results.children].forEach((b, i) => b.classList.toggle('active', i === hi)); }
  if (e.key === 'Enter' && hits[hi]) { e.preventDefault(); jump(hits[hi]); }
  if (e.key === 'Escape') { q.value = ''; showResults(); q.blur(); }
});
results.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) jump(hits[+b.dataset.i]); });
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); q.focus(); q.select(); } });
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) results.classList.remove('open'); });
if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) $('kbd').textContent = 'Ctrl K';

/* ---------- start ---------- */
$('stamp').textContent = 'v' + DATA.meta.version + ' · built ' + DATA.meta.date + (DATA.meta.commit ? ' · ' + DATA.meta.commit : '') + ' · ' + DATA.meta.counts.files.toLocaleString('en') + ' files';
const start = parseHash();
commit(viewOf(start.id), start.sel);
})();
