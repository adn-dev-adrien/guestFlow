// specs/plugins/plugins-phase-1-sdk.md rules 16, 52, 54, 55 (loop t1 AS-3) — the CLIENT half of plugin-core-hardening-floor: a plugin whose client
// code imports an export of `client/src/plugins/sdk/index.js` asks for the SDK that first shipped it. The core SDK's floor list only scans
// the server sources; without this one a client-only dependency on a newer export would let an older core load a bundle that crashes.
// Exports recorded here are the ones whose SDK minor is written next to them in the barrel; the 2.30-2.32 numbers are those of the
// renumberings of 2026-11-15 and 2026-11-17 (StaySalesSection 2.30.0, SuggestedArticlesStep / SalePaymentLink / StandaloneSaleDialog 2.32.0 — the last one added in loop t2 AS2-1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { readSourceManifest } = require('../shared/pluginManifest');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { satisfies } = require('../shared/semverRange');

const CLIENT_PLUGINS = path.join(__dirname, '..', '..', '..', 'client', 'src', 'plugins');
const SERVER_PLUGINS = path.join(__dirname, '..', 'plugins');

const CLIENT_EXPORTS = [
  { names: ['FilterChip', 'PlatformPenaltyDialog'], sdk: '2.9.0' },
  { names: ['TenderLines', 'TENDER_TEXTS'], sdk: '2.24.0' },
  { names: ['usePostalCodeCities'], sdk: '2.25.0' },
  { names: ['ClientPickerField'], sdk: '2.27.0' },
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 12 — master's SDK 2.29.0 export, merged 2026-11-17.
  { names: ['TransactionRef'], sdk: '2.29.0' },
  { names: ['StaySalesSection'], sdk: '2.30.0' },
  { names: ['SuggestedArticlesStep', 'SalePaymentLink', 'StandaloneSaleDialog'], sdk: '2.32.0' },
  // Loop t20 UI20-1 — the dialogs that render a sale block wait for its code (rule 54, reading 2026-11-18).
  { names: ['useSaleComponentsReady'], sdk: '2.32.0' },
  // Loop t22 UI22-1 — the sale dialogs keep the focus when an answer removes the control holding it (rule 54, reading 2026-11-18).
  { names: ['FocusKeeper'], sdk: '2.32.0' },
  // Loop t25 (specs/payments/mixed-method-payments.md rule 59 reading of 2026-11-19): the lines' report a commit may send.
  { names: ['tendersForDue'], sdk: '2.32.0' },
  // Loop t26 (specs/plugins/plugins-phase-1-sdk.md rule 58) — the money-dialog contract, one module.
  { names: ['useMoneyCommit', 'PreviewFailure', 'MoneyActions', 'useTenderDraft', 'isRetryable'], sdk: '2.32.0' },
  // specs/planning/mobile-dashboard-exercise-cash.md rule 8 — the identity line of a home subject's row, linking to the fiche.
  { names: ['ReservationLinkLine'], sdk: '2.34.0' },
  // specs/planning/dashboard-upcoming-events.md rules 9-10 — the tile of the home's « Événements à venir ».
  { names: ['DayEventTile'], sdk: '2.65.0' },
  // specs/planning/dashboard-events-fiche-and-sas.md rule 4 — the SAS button of a card or tile.
  { names: ['SasLaunchButton'], sdk: '2.68.0' },
  // specs/devis/devis-created-date-and-home-rows.md rules 5-7 — the home's one row per website request.
  { names: ['displayDateShort', 'relativeFromNow', 'devisPath'], sdk: '2.39.0' },
  // specs/design-system/field-labels-and-notes.md rules 2, 6 — the shared time field and the note under a group of fields.
  { names: ['TimeField', 'FieldNote'], sdk: '2.48.0' },
  // specs/resources/outside-booking-fiche-page.md rules 22-23, §4.2 — the parts of the session fiche it shares with the reservation fiche.
  {
    names: ['FicheLayout', 'FicheSectionCard', 'ClientSectionCard', 'ClientDialog', 'EMPTY_CLIENT', 'resolveDuplicateClient', 'AdjustedPriceBlock', 'PaymentLedger', 'usePaymentLedgerPanels', 'SummaryCard', 'SummaryRow', 'SummaryGroupLabel', 'OfferButton', 'OfferedAmount', 'HistoryPanel', 'MiniPlanningStrip', 'OptionRow', 'ReservationFormProvider', 'PaymentMarkForm', 'useUnsavedGuard', 'getFromParam', 'navigateBack', 'navigateBackWithFrom', 'sasLockTooltip'],
    sdk: '2.53.0',
  },
  // specs/payments/fiche-payment-coverage.md — the frame that tints a paid line with its payment, and the chips that pick a payment.
  {
    names: ['CoverageFrame', 'PaymentCoverageChips'],
    sdk: '2.69.0',
  },
  // specs/resources/outside-booking-fiche-page.md rules 31, 35 — the arrival SAS wizard's shared parts, used by the stay SAS and the session SAS.
  { names: ['SasWizardShell', 'SasStepBody', 'SasSettlementButtons', 'SasToggleList', 'SasToggleRow', 'SasRecapFrame'], sdk: '2.53.0' },
  { names: ['SasAnswerButtons', 'SasIntroDateRow', 'SasQtyRow'], sdk: '2.53.0' },
  // specs/resources/outside-booking-client-record.md rule 6 — the badges of the stay's client card, worn by the session fiche's.
  { names: ['LanguageBadge', 'OriginBadge'], sdk: '2.72.0' },
  // specs/resources/resource-ignition-and-session-push.md rule 8 — a session-start push opens the arrival SAS of the session's page.
  { names: ['useSasDeepLink'], sdk: '2.76.0' },
  // specs/site/promo-codes.md §4.2 — the standard list page (bar, states, cards) the « Codes promo » page renders with.
  { names: ['DataPageScaffold'], sdk: '2.78.0' },
];

const floorOf = (text) => CLIENT_EXPORTS
  .filter(({ names }) => names.some((n) => new RegExp(`\\b${n}\\b`).test(text)))
  .map(({ names, sdk }) => ({ feature: names.join(', '), sdk }));

function sources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') out.push(...sources(full));
    } else if (/\.jsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

const clientBarrel = fs.existsSync(CLIENT_PLUGINS) ? fs.readFileSync(path.join(CLIENT_PLUGINS, 'sdk', 'index.js'), 'utf8') : '';

test('rule 55: every export of the list is still exported by the client SDK barrel', { skip: !clientBarrel }, () => {
  for (const { names } of CLIENT_EXPORTS) for (const n of names) assert.match(clientBarrel, new RegExp(`\\b${n}\\b`), `${n} left the barrel`);
});

// Loop t2 AS2-1: StandaloneSaleDialog shipped under its « SDK 2.32.0 » comment with no row. From 2.24.0 on, every export placed right under a
// comment naming its SDK must carry a row at that SDK, so the list cannot fall behind the barrel again.
test('rule 55: every barrel export announced with an SDK ≥ 2.24.0 has its row in the list, at that SDK', { skip: !clientBarrel }, () => {
  const lines = clientBarrel.split('\n');
  const listed = new Map(CLIENT_EXPORTS.flatMap(({ names, sdk }) => names.map((n) => [n, sdk])));
  let checked = 0;
  lines.forEach((line, i) => {
    const announced = /^\/\/.*\bSDK (\d+\.\d+\.\d+)\.?\s*$/.exec(line);
    if (!announced || !satisfies(announced[1], '>=2.24.0')) return;
    for (let j = i + 1; j < lines.length && lines[j].startsWith('export '); j += 1) {
      const names = /^export \{([^}]*)\}/.exec(lines[j])[1].split(',').map((p) => p.trim().split(/\s+as\s+/).pop());
      for (const n of names) {
        assert.equal(listed.get(n), announced[1], `${n} is announced at SDK ${announced[1]} but has no matching row in CLIENT_EXPORTS`);
        checked += 1;
      }
    }
  });
  assert.ok(checked >= 8, `only ${checked} announced exports read: the barrel's comment format changed`);
});

test('rule 55: the discovery sees a destructured import and ignores a similarly named word', () => {
  assert.deepEqual(floorOf("import { api, SalePaymentLink } from 'guestflow/sdk/ui';").map((h) => h.sdk), ['2.32.0']);
  assert.deepEqual(floorOf('const MySalePaymentLinkish = 1; StaySalesSections;'), []);
});

test('rule 55: the SDK that ships the client exports is at least the highest floor listed', () => {
  for (const { sdk } of CLIENT_EXPORTS) assert.ok(satisfies(SDK_VERSION, `>=${sdk}`), `${SDK_VERSION} < ${sdk}`);
});

if (fs.existsSync(CLIENT_PLUGINS)) {
  for (const entry of fs.readdirSync(CLIENT_PLUGINS, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'sdk' || entry.name === '__tests__') continue;
    if (!fs.existsSync(path.join(SERVER_PLUGINS, entry.name, 'manifest.json'))) continue;
    const text = sources(path.join(CLIENT_PLUGINS, entry.name)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const hits = floorOf(text);
    if (!hits.length) continue;
    test(`rule 55: ${entry.name}: its client code uses ${hits.map((h) => h.feature).join(' + ')}, so its manifest refuses an SDK before the floor`, () => {
      const m = readSourceManifest(entry.name);
      for (const h of hits) {
        const [major, minor] = h.sdk.split('.').map(Number);
        assert.equal(satisfies(`${major}.${minor - 1}.0`, m.sdk), false, `${entry.name} ${m.sdk} still loads on SDK before ${h.sdk} (${h.feature})`);
      }
      assert.ok(satisfies(SDK_VERSION, m.sdk));
    });
  }
}
