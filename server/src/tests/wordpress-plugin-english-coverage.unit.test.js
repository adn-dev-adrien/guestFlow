/**
 * specs/site/site-english-version.md rules 49 and 59 (widened 2026-11-28) — every string the plugin shows reaches English, whichever block shows it.
 *
 * The English-strings guard read `blocks/booking/view.js` only, so the session tunnel (4.5.0) shipped with 45 of 78 keys untranslated and the gift-voucher block with 4: the live
 * `/en/nordic-bath/` read « Choose a time » beside « Réserver une séance ». The block list is read from `GF_Blocks::BLOCKS`, so a block added later cannot escape the check; the shared
 * assets that draw text (`voucher-parts.js`, `voucher-card.js`, `runtime.js`) are read too, and so are the admin strings (updater refusals, settings notes).
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const read = (...parts) => fs.readFileSync(path.join(PLUGIN, ...parts), 'utf8');

const blocksPhp = read('includes', 'class-gf-blocks.php');
const po = read('languages', 'guestflow-booking-en_GB.po');

function catalogue() {
  const entries = {};
  let key = null;
  let target = null;
  let buffer = '';
  const flush = () => { if (key !== null && target === 'msgstr') entries[key] = buffer; };
  for (const line of po.split('\n')) {
    const m = /^(msgid|msgstr)\s+"([\s\S]*)"$/.exec(line.trim());
    const cont = /^"([\s\S]*)"$/.exec(line.trim());
    if (m) {
      if (m[1] === 'msgid') { flush(); key = m[2]; target = 'msgid'; buffer = ''; } else { target = 'msgstr'; buffer = m[2]; }
    } else if (cont && target) {
      if (target === 'msgid') key += cont[1]; else buffer += cont[1];
    } else if (line.trim() === '') { flush(); key = null; target = null; buffer = ''; }
  }
  flush();
  return entries;
}

const unescapePo = (s) => s.replace(/\\"/g, '"').replace(/\\n/g, '\n');
const declared = new Map([...blocksPhp.matchAll(/'([A-Za-z0-9_]+)'\s*=>\s*__\('((?:[^'\\]|\\.)*)'/g)].map((m) => [m[1], m[2].replace(/\\'/g, "'")]));
const english = catalogue();
const translated = (source) => Object.keys(english).some((id) => unescapePo(id) === source && english[id] !== '');

/** Every file that draws text: the views of `GF_Blocks::BLOCKS` (an alias runs its target's) and the shared scripts. */
function textFiles() {
  const list = /private const BLOCKS = \[([^\]]*)\]/.exec(blocksPhp)[1].match(/'([a-z-]+)'/g).map((q) => q.slice(1, -1));
  const alias = Object.fromEntries([...(/private const VIEW_OF = \[([^\]]*)\]/.exec(blocksPhp) || [, ''])[1].matchAll(/'([a-z-]+)'\s*=>\s*'([a-z-]+)'/g)].map((m) => [m[1], m[2]]));
  const views = list.map((name) => path.join('blocks', alias[name] || name, 'view.js'));
  return [...new Set([...views, path.join('assets', 'voucher-parts.js'), path.join('assets', 'voucher-card.js'), path.join('assets', 'billing-parts.js'), path.join('assets', 'runtime.js')])];
}

test('rule 59 — the block list is read from GF_Blocks::BLOCKS and every view exists', () => {
  const files = textFiles();
  assert.ok(files.length >= 8, `only ${files.length} files read — the extraction broke`);
  files.forEach((file) => assert.ok(fs.existsSync(path.join(PLUGIN, file)), `${file} is listed but missing`));
});

test('rule 59 — every key a block view or a shared script looks up (directly, or by name in a table) is declared and has its English', () => {
  const failures = [];
  textFiles().forEach((file) => {
    const source = read(file);
    const direct = [...source.matchAll(/GF\.t\(\s*'([A-Za-z0-9_]+)'/g)].map((m) => m[1]);
    const named = [...source.matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1]).filter((token) => declared.has(token));
    const undeclared = [...new Set(direct)].filter((key) => !declared.has(key));
    const untranslated = [...new Set([...direct, ...named])].filter((key) => declared.has(key) && !translated(declared.get(key)));
    if (undeclared.length) failures.push(`${file}: no French source for ${undeclared.join(', ')}`);
    if (untranslated.length) failures.push(`${file}: no English for ${untranslated.join(', ')}`);
  });
  assert.deepStrictEqual(failures, []);
});

test('rule 59 — the admin strings of the updater and the settings page have their English', () => {
  const missing = [];
  ['class-gf-updater.php', 'class-gf-settings.php'].forEach((file) => {
    const source = read('includes', file);
    [...source.matchAll(/__\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'guestflow-booking'/g)].forEach((m) => {
      const text = m[1].replace(/\\'/g, "'");
      if (/[A-Za-zÀ-ÿ]/.test(text) && /[éèêàùçôîï]|\b(Le|La|Les|Une|Un|Impossible|Page|Réserver|Aucune|Sélectionnez|Vous)\b/.test(text) && !translated(text)) missing.push(`${file}: ${text}`);
    });
  });
  assert.deepStrictEqual(missing, []);
});
