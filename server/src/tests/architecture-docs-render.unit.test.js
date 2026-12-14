// specs/tech/architecture-docs-site.md rules 6 (one self-contained HTML), 8 (committed snapshot shows version and date), 9 (docs:open builds
// into a git-ignored file), 10 (dormant Pages workflow), 11 (navigation, spec pages), 12 (mobile), 13 (readable at scale) and 14 (the delivery
// loop gains a step).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let built;
const site = async () => {
  if (!built) {
    const { loadAll, buildStamp } = await load('scripts/architecture/build.mjs');
    const { runChecks } = await load('scripts/architecture/check.mjs');
    const { buildSite, renderHtml } = await load('scripts/architecture/render.mjs');
    const data = await loadAll(ROOT);
    const result = runChecks(data);
    const s = buildSite({ ...data, mapping: result.mapping, specCheck: result.specCheck, stamp: buildStamp(ROOT) });
    built = { site: s, html: renderHtml(s) };
  }
  return built;
};

test('rule 6 — the built HTML fetches nothing from the network: no http(s) src, stylesheet href, @import or url()', async () => {
  const { html } = await site();
  const outside = html.replace(/<script id="data"[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(outside, /\b(?:src|href|action|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\//i);
  assert.doesNotMatch(outside, /@import/i);
  assert.doesNotMatch(outside, /url\(\s*["']?\s*(?:https?:)?\/\//i);
  assert.doesNotMatch(outside, /<link[^>]+rel=["']?stylesheet/i);
  assert.doesNotMatch(outside, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/);
  assert.match(html, /<style>[\s\S]+<\/style>/);
  assert.doesNotMatch(html, /<script[^>]+\bsrc=/i);
});

test('rule 6 — the data cannot close its own script tag: a spec title holding </script><b> and U+2028 round-trips and the HTML has one data script', async () => {
  const { site: real } = await site();
  const { renderHtml } = await load('scripts/architecture/render.mjs');
  const nasty = 'Evil </script><b>bold</b> <!-- \u2028 and \u2029 end';
  const fixture = { ...real, specs: real.specs.map((x, i) => (i === 0 ? { ...x, title: nasty } : x)) };
  const html = renderHtml(fixture);
  const blocks = [...html.matchAll(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1, 'exactly one data script, closed exactly once');
  const raw = blocks[0][1];
  assert.ok(!raw.includes('</script'), 'no closing tag inside the data');
  assert.ok(!raw.includes('\u2028') && !raw.includes('\u2029'), 'line separators are escaped');
  assert.equal(JSON.parse(raw).specs[0].title, nasty);
  assert.equal((html.match(/<\/script>/g) || []).length, (html.match(/<script\b/g) || []).length, 'every script tag is closed once');
  assert.deepEqual(JSON.parse(raw).meta.counts, real.meta.counts);
});

test('rule 8 — the stamp carries the version of package.json and the build date; the snapshot is committed', async () => {
  const { site: s, html } = await site();
  const pkg = JSON.parse(read('package.json'));
  assert.equal(s.meta.version, pkg.version);
  assert.match(s.meta.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(html.includes(`v${pkg.version} · built ${s.meta.date}`));
  assert.match(read('docs/architecture/index.html'), /v\d+\.\d+\.\d+ · built \d{4}-\d{2}-\d{2}/);
  const skill = read('.claude/skills/guestflow-release/SKILL.md');
  assert.match(skill, /Step 4b/);
  assert.match(skill, /build\.mjs --snapshot/);
  assert.match(skill, /git add [^\n]*docs\/architecture\/index\.html/);
});

test('rule 9 — docs:open and docs:build write to a git-ignored path; the snapshot path is only for --snapshot', async () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['docs:open'], /--open/);
  assert.match(pkg.scripts['docs:build'], /build\.mjs$/);
  const { LOCAL_OUT, SNAPSHOT_OUT } = await load('scripts/architecture/build.mjs');
  assert.notEqual(LOCAL_OUT, SNAPSHOT_OUT);
  assert.match(read('.gitignore'), new RegExp(`^${path.posix.dirname(LOCAL_OUT).replace(/[.]/g, '\\.')}/$`, 'm'));
  const src = read('scripts/architecture/build.mjs');
  for (const opener of ['open', 'xdg-open', 'start']) assert.ok(src.includes(`'${opener}'`), opener);
});

test('rule 10 — the Pages workflow is gated on ARCH_DOCS_PAGES, triggered by master pushes on analysed files, pinned, and calls no API', () => {
  const wf = read('.github/workflows/architecture-docs.yml');
  const code = wf.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(code, /if: vars\.ARCH_DOCS_PAGES == 'true'/);
  assert.match(code, /branches: \[master\]/);
  for (const p of ['server/src/**', 'client/src/**', 'docs/architecture/**', 'specs/**']) assert.ok(code.includes(`'${p}'`), p);
  for (const a of ['configure-pages', 'upload-pages-artifact', 'deploy-pages']) assert.match(code, new RegExp(`uses: actions/${a}@[0-9a-f]{40} # v`), a);
  assert.match(code, /node-version-file: \.nvmrc/);
  for (const p of ['server/scripts/**', 'package.json']) assert.ok(code.includes(`'${p}'`), p);
  assert.match(code, /cancel-in-progress: false/);
  const [top, jobs] = code.split(/^jobs:/m);
  assert.match(top, /permissions:\n  contents: read\n/);
  assert.doesNotMatch(top, /pages: write|id-token: write/, 'the write permissions are not workflow-wide');
  const deploy = jobs.slice(jobs.indexOf('  deploy:'));
  assert.match(deploy, /permissions:[\s\S]*pages: write[\s\S]*id-token: write/);
  assert.doesNotMatch(jobs.slice(0, jobs.indexOf('  deploy:')), /pages: write|id-token: write/, 'the build job holds no write permission');
  assert.doesNotMatch(code, /api\.github\.com|gh api|enablement|runs-on: self-hosted/);
});

test('rule 11 — navigation: hash deep links and hashchange, ⌘K search, breadcrumb, level pills, spec pages, animated zoom', () => {
  const js = read('scripts/architecture/template/app.js');
  for (const needle of ["addEventListener('hashchange'", 'metaKey', 'ctrlKey', "$('crumbs')", "$('levelsNav')", 'animateVB', "viewOf(id)", "'spec/'"]) assert.ok(js.includes(needle), needle);
  const html = read('scripts/architecture/template/index.html');
  assert.match(html, /id="levelsNav"/);
  assert.match(html, /id="crumbs"/);
  assert.match(html, /placeholder="Box, module, function, table, spec…"/);
});

test('rule 11 — every spec has a page with status, title, rules and the boxes it touches; a component lists its linked specs', async () => {
  const { site: s } = await site();
  const spec = s.specs.find((x) => x.id === 'tech/architecture-docs-site');
  assert.ok(spec, 'this spec is on the site');
  assert.equal(typeof spec.t, 'string');
  assert.ok(spec.st);
  assert.ok(spec.r.length >= 14, 'its rules are listed');
  assert.ok(s.components.some((c) => c.s.length > 0), 'components carry linked specs');
  assert.ok(s.views['api/reservations'].mods.length > 0);
  const reservations = s.components.find((c) => c.k === 'api/reservations');
  assert.ok(reservations.sn > 0, 'the reservations box is linked to specs through §4 paths');
});

test('rule 12 — mobile: the diagram scrolls inside its frame, the panel moves below, the page never scrolls sideways', () => {
  const css = read('scripts/architecture/template/style.css');
  assert.match(css, /\.stage \.scroll\{overflow-x:auto/);
  assert.match(css, /@media \(max-width:900px\)\{\.explorer\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /min-width:calc\(var\(--vbw/);
  assert.match(css, /body\{[^}]*overflow-x:hidden/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /prefers-color-scheme:dark/);
  assert.match(read('scripts/architecture/template/index.html'), /name="viewport"/);
});

test('rule 13 — a component diagram draws at most MAX_MODULES modules, the rest sit in the collapsible list', async () => {
  const { site: s } = await site();
  const { MAX_MODULES, MAX_ER_TABLES } = await load('scripts/architecture/render.mjs');
  const utils = s.views['api/shared-utils'];
  const reservations = s.views['api/reservations'];
  assert.ok(reservations.total > MAX_MODULES, 'a big component');
  assert.equal(reservations.nodes.length, MAX_MODULES);
  assert.equal(reservations.mods.length, reservations.total, 'every module is listed');
  assert.ok(utils.nodes.length <= MAX_MODULES);
  for (const v of Object.values(s.views).filter((x) => x.kind === 'er')) assert.ok(v.nodes.length <= MAX_ER_TABLES + 6, v.id);
  for (const v of Object.values(s.views).filter((x) => x.kind === 'c4' || x.kind === 'modules')) assert.ok(v.edges.length <= 40, v.id);
});

test('rule 14 — CLAUDE.md and the spec template state the step: update model.mjs, run docs:check', () => {
  const claude = read('CLAUDE.md');
  assert.match(claude, /docs\/architecture\/model\.mjs/);
  assert.match(claude, /npm run docs:check/);
  assert.match(claude, /### Architecture map/);
  assert.match(claude, /3\.1[\s\S]*architecture map/i);
  const template = read('specs/TEMPLATE.md');
  assert.match(template, /docs\/architecture\/model\.mjs/);
  assert.match(template, /docs:check/);
});
