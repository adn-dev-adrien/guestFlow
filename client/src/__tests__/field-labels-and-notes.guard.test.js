/**
 * specs/design-system/field-labels-and-notes.md rule 8 — field titles and notes are owned by the theme and the shared
 * components, never by a page: no negative top margin (a note pulled up under a field slid under it on Safari), no
 * field contradicting the theme's titles, a native date/time input only through DateField / TimeField, and the
 * notch's transition set in the theme alone.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

// Negative top margins that are not a note under a field (rule 7). Each file is allowed with its reason.
const NEGATIVE_MARGIN_ALLOWED = {
  'components/PageActionBar.jsx': 'tabs row pulled under the bar title',
  'components/PluginCard.jsx': 'details row pulled toward the card header',
  'components/VatRegimeSwitchDialog.jsx': 'radio aligned with its first text line',
  'plugins/guest-app/GuestAppItemFields.jsx': 'icon button aligned with its field row',
  'plugins/online-payment/LinkTransactionDialog.jsx': 'checkbox aligned with its text line',
  'pages/ReservationPage.jsx': 'chip aligned with its text line',
  'pages/OnboardingPage.jsx': 'a checkbox and a password field pulled toward the field they qualify, inside a Stack gap',
  'components/SettingsSmtpSection.jsx': 'caption pulled under the section header row, inside a Stack gap',
  'components/DataChecksPanel.jsx': 'caption pulled under the Panel title',
  'pages/TouristTaxPage.jsx': 'caption pulled under the Panel title',
  'pages/settings/EmailSettingsPage.jsx': 'caption pulled toward the card above it, no field involved',
  'plugins/accounting-export/AccountingPage.jsx': 'link pulled toward the card above it, no field involved',
  'plugins/accounting-export/PlatformAccountsLink.jsx': 'caption pulled toward the section above it, no field involved',
  'pages/FinancePage.jsx': 'notice pulled under the hero tiles, no field involved',
};

const NEGATIVE_TOP_MARGIN = /\b(?:mt|marginTop)\s*:\s*['"`]?-/;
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
  ["sx={{ mt: -1 }}", "sx={{ mt: '-8px !important' }}", 'marginTop: -4', "{ marginTop: '-0.5rem' }"].forEach((s) => expect(s).toMatch(NEGATIVE_TOP_MARGIN));
  ['sx={{ mt: 1 }}', 'sx={{ mb: -1 }}', 'mt: theme.spacing(1)'].forEach((s) => expect(s).not.toMatch(NEGATIVE_TOP_MARGIN));
  ['shrink: false', 'notched={false}', 'notched: false'].forEach((s) => expect(s).toMatch(FIELD_CONTRADICTION));
  ['<TextField type="date" />', "type: 'time'", 'type="datetime-local"', "type={'date'}"].forEach((s) => expect(s).toMatch(NATIVE_TYPE));
  ['type="number"', 'type="email"', 'dateType="date"'].forEach((s) => expect(s).not.toMatch(NATIVE_TYPE));
  ["'& legend': { transition: 'none' }", "'& legend': {\n  transition: 'none',\n}"].forEach((s) => expect(s).toMatch(LEGEND_TRANSITION));
  expect('<legend>Titre</legend>\n<Fade transition />').not.toMatch(LEGEND_TRANSITION);
});

test('rule 7 — no negative top margin outside the allow-list', () => {
  expect(offenders(NEGATIVE_TOP_MARGIN, (rel) => rel in NEGATIVE_MARGIN_ALLOWED)).toEqual([]);
});

test('rule 7 — every allow-listed file still needs its entry', () => {
  const stale = Object.keys(NEGATIVE_MARGIN_ALLOWED).filter((rel) => !files.some((f) => f.rel === rel && NEGATIVE_TOP_MARGIN.test(f.text)));
  expect(stale).toEqual([]);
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
