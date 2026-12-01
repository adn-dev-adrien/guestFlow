/**
 * specs/design-system/field-labels-and-notes.md rule 8 — field titles and notes are owned by the theme and the shared
 * components, never by a page: no negative top margin (a note pulled up under a field slid under it on Safari), no
 * field contradicting the theme's titles, a native date/time input only through DateField / TimeField, and the
 * notch's transition set in the theme alone.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

// Negative top margins that are not a note under a field (rule 7): each file with its exact number of cases and their
// reason, so a new one in an allow-listed file still fails.
const NEGATIVE_MARGIN_ALLOWED = {
  'components/PageActionBar.jsx': [1, 'tabs row pulled under the bar title'],
  'components/PluginCard.jsx': [1, 'details row pulled toward the card header'],
  'components/VatRegimeSwitchDialog.jsx': [1, 'radio aligned with its first text line'],
  'plugins/guest-app/GuestAppItemFields.jsx': [1, 'icon button aligned with its field row'],
  'plugins/online-payment/LinkTransactionDialog.jsx': [1, 'checkbox aligned with its text line'],
  'components/fiche/ClientSectionCard.jsx': [1, 'chip aligned with its text line'],
  'components/DataChecksPanel.jsx': [1, 'caption pulled under the Panel title'],
  'pages/TouristTaxPage.jsx': [1, 'caption pulled under the Panel title'],
  'pages/settings/EmailSettingsPage.jsx': [1, 'caption pulled toward the card above it, no field involved'],
  'plugins/accounting-export/AccountingPage.jsx': [1, 'link pulled toward the card above it, no field involved'],
  'plugins/accounting-export/PlatformAccountsLink.jsx': [1, 'caption pulled toward the section above it, no field involved'],
  'pages/FinancePage.jsx': [1, 'notice pulled under the hero tiles, no field involved'],
  'utils/visuallyHidden.js': [1, 'screen-reader-only clip (margin: -1px), nothing visible'],
};

const NEGATIVE_TOP_MARGIN = /\b(?:mt|my|marginTop|marginBlock(?:Start)?)\s*(?::|=\{)\s*(?:\{[^}]*?)?['"`]?\s*-\s*\d|\bmargin\s*:\s*['"`]\s*-\s*\d/;
const FIELD_CONTRADICTION = /shrink\s*:\s*false|notched\s*=\s*\{\s*false\s*\}|notched\s*:\s*false/;
const NATIVE_TYPE = /\btype\s*=\s*(?:\{\s*)?['"](?:date|time|datetime-local)['"]|\btype\s*:\s*['"](?:date|time|datetime-local)['"]/;
const LEGEND_TRANSITION = /['"`][^'"`\n]*\blegend\b[^'"`\n]*['"`]\s*:\s*\{[^}]*transition/;
const NATIVE_TYPE_OWNERS = ['components/DateField.jsx', 'components/TimeField.jsx'];

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
    return /\.jsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

const files = sources(ROOT).map((full) => ({ rel: path.relative(ROOT, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') }));
const offenders = (pattern, skip = () => false) => files
  .filter(({ rel }) => !skip(rel))
  .flatMap(({ rel, text }) => text.split('\n').map((line, i) => (pattern.test(line) ? `${rel}:${i + 1}` : null)).filter(Boolean));

test('rule 8 — the patterns match what they are meant to catch', () => {
  ["sx={{ mt: -1 }}", "sx={{ mt: '-8px !important' }}", 'marginTop: -4', "{ marginTop: '-0.5rem' }", 'my: -1', 'mt: { xs: -1 }',
    'mt: { xs: 1, sm: -0.5 }', 'mt={-1}', "margin: '-8px 0 0'", 'marginBlockStart: -2'].forEach((s) => expect(s).toMatch(NEGATIVE_TOP_MARGIN));
  ['sx={{ mt: 1 }}', 'sx={{ mb: -1 }}', 'mt: theme.spacing(1)', 'mt: 1, mb: -1', "margin: '8px -4px'", 'ml: -0.5'].forEach((s) => expect(s).not.toMatch(NEGATIVE_TOP_MARGIN));
  ['shrink: false', 'notched={false}', 'notched: false'].forEach((s) => expect(s).toMatch(FIELD_CONTRADICTION));
  ['<TextField type="date" />', "type: 'time'", 'type="datetime-local"', "type={'date'}"].forEach((s) => expect(s).toMatch(NATIVE_TYPE));
  ['type="number"', 'type="email"', 'dateType="date"'].forEach((s) => expect(s).not.toMatch(NATIVE_TYPE));
  ["'& legend': { transition: 'none' }", "'& legend': {\n  transition: 'none',\n}"].forEach((s) => expect(s).toMatch(LEGEND_TRANSITION));
  expect('<legend>Titre</legend>\n<Fade transition />').not.toMatch(LEGEND_TRANSITION);
});

test('rule 7 — no negative top margin outside the allow-list, and none more than it counts', () => {
  const found = {};
  offenders(NEGATIVE_TOP_MARGIN).forEach((where) => { const rel = where.split(':')[0]; found[rel] = (found[rel] || 0) + 1; });
  const unexpected = Object.entries(found)
    .filter(([rel, n]) => n !== (NEGATIVE_MARGIN_ALLOWED[rel] || [0])[0])
    .map(([rel, n]) => `${rel}: ${n} (allowed ${(NEGATIVE_MARGIN_ALLOWED[rel] || [0])[0]})`);
  expect(unexpected).toEqual([]);
});

test('rule 7 — every allow-listed file still needs its entry', () => {
  const stale = Object.keys(NEGATIVE_MARGIN_ALLOWED).filter((rel) => !files.some((f) => f.rel === rel && NEGATIVE_TOP_MARGIN.test(f.text)));
  expect(stale).toEqual([]);
});

test('rule 3 — a local shrink: true outside DateField / TimeField says why, on its line or just above', () => {
  const silent = files
    .filter(({ rel }) => !NATIVE_TYPE_OWNERS.includes(rel))
    .flatMap(({ rel, text }) => {
      const lines = text.split('\n');
      return lines.map((line, i) => (/shrink\s*:\s*true/.test(line)
        && !lines.slice(Math.max(0, i - 3), i + 1).some((l) => /\/\/|\{\/\*|\/\*/.test(l)) ? `${rel}:${i + 1}` : null)).filter(Boolean);
    });
  expect(silent).toEqual([]);
});

test('rule 4 — no field contradicts the theme (shrink: false, notched={false})', () => {
  expect(offenders(FIELD_CONTRADICTION)).toEqual([]);
});

test('rule 2 — a native date / time input goes through DateField or TimeField', () => {
  expect(offenders(NATIVE_TYPE, (rel) => NATIVE_TYPE_OWNERS.includes(rel))).toEqual([]);
});

test('rule 1 — the notch legend transition is set in the theme, nowhere else', () => {
  const elsewhere = files.filter(({ rel, text }) => rel !== 'theme.js' && LEGEND_TRANSITION.test(text)).map(({ rel }) => rel);
  expect(elsewhere).toEqual([]);
  const theme = files.find(({ rel }) => rel === 'theme.js').text;
  expect(theme).toMatch(/'& legend':\s*\{\s*transition:\s*'none'\s*\}/);
});
