// The layout of the Playwright projects (specs/tech/e2e-playwright-smoke-suite.md rule 20), with no dependency so
// that both playwright.config.js and a server unit test can read it.
//
// Specs that rewrite global state never overlap another spec: each gets a project of its own that depends
// on the main one. A dependency is the only way Playwright orders projects, so a failure of the main
// project skips them — the price of never running a VAT or laundry spec against a state in flux.

const BANK_RECONCILIATION_SPEC = /reconciliation-assisted-matching\.spec\.js$/;
// Seeds the same stored Qonto connection and removes it afterwards: it runs after the spec above, never beside it.
const BANK_LINK_ANY_FICHE_SPEC = /reconciliation-link-any-fiche\.spec\.js$/;
// The laundry-days spec rewrites the global laundry schedule (Tuesday + Thursday for a while): a spec that
// places an extra trip on a « free » Thursday (laundry-extra-trip) would be refused if it ran meanwhile.
const LAUNDRY_SCHEDULE_SPEC = /laundry-days\.spec\.js$/;
// Specs that switch a plugin off and on again (global state: its routes answer 404 and its pages show their empty state meanwhile). Run beside the
// specs that use the plugin (domain-privatization.spec.js closes every property for its dates), hourly-resources.spec.js made outside-visit and hourly-resources-client-picker fail in every parallel run (loop t2).
const PLUGIN_TOGGLE_SPECS = [/(^|\/)hourly-resources\.spec\.js$/, /(^|\/)neat\.spec\.js$/, /(^|\/)online-payment\.spec\.js$/, /(^|\/)plugins-page\.spec\.js$/, /(^|\/)booking-intake\.spec\.js$/, /(^|\/)domain-privatization\.spec\.js$/, /(^|\/)gift-voucher-delete-and-hide\.spec\.js$/, /(^|\/)gift-voucher-invoice\.spec\.js$/, /(^|\/)promo-codes\.spec\.js$/, /(^|\/)gift-voucher-release-hold\.spec\.js$/, /(^|\/)promo-code-release-use\.spec\.js$/, /(^|\/)voucher-paid-badge\.spec\.js$/];
// The support access request is a banner of the whole app until it is answered: beside the main project it pushed the layout of
// mobile/page-tabs 238 px down mid-measure (loop t3 P3-4).
// A connected payment provider (the stored Qonto marker) is global state too: online-payment.spec.js reads a database with none, so it runs after the toggles and the bank projects.
const COMPLEMENT_REQUEST_SPEC = /(^|\/)complement-request\.spec\.js$/;
const SUPPORT_ACCESS_SPEC = /(^|\/)support-access\.spec\.js$/;
// Specs that rewrite the global VAT regime / rate, in the order they run.
const VAT_STATE_SPECS = [/vat-regime-switch\.spec\.js$/, /vat-franchise\.spec\.js$/, /vat-roundtrip\.spec\.js$/];

const PROJECTS = [
  { name: 'chromium', testIgnore: [BANK_RECONCILIATION_SPEC, BANK_LINK_ANY_FICHE_SPEC, LAUNDRY_SCHEDULE_SPEC, SUPPORT_ACCESS_SPEC, COMPLEMENT_REQUEST_SPEC, ...VAT_STATE_SPECS, ...PLUGIN_TOGGLE_SPECS] },
  // Right after the main project and before the other global-state projects: online-payment.spec.js reads a database where no provider is
  // connected, which bank-reconciliation ends.
  // One worker: its specs switch plugins off under one another too — online-payment.spec.js turning the plugin off left the card sale of
  // gift-voucher-invoice.spec.js with no invoicing in every local run (CI runs one worker anyway).
  { name: 'plugin-toggles', testMatch: PLUGIN_TOGGLE_SPECS, dependencies: ['chromium'], workers: 1 },
  // Seeds a stored Qonto connection into the shared database.
  { name: 'bank-reconciliation', testMatch: BANK_RECONCILIATION_SPEC, dependencies: ['plugin-toggles'], workers: 1 },
  { name: 'bank-link-any-fiche', testMatch: BANK_LINK_ANY_FICHE_SPEC, dependencies: ['bank-reconciliation'], workers: 1 },
  { name: 'complement-request', testMatch: COMPLEMENT_REQUEST_SPEC, dependencies: ['bank-link-any-fiche'], workers: 1 },
  // One chain, never side by side (test-suite-diet rule 2: the chromium project has 4 workers, so a shared worker no longer serialises the projects):
  // laundry creates reservations during the bank reconciliation, the support-access banner covers the whole app.
  { name: 'laundry-schedule', testMatch: LAUNDRY_SCHEDULE_SPEC, dependencies: ['complement-request'], workers: 1 },
  { name: 'support-access', testMatch: SUPPORT_ACCESS_SPEC, dependencies: ['laundry-schedule'], workers: 1 },
  // After the three projects above, never beside them: the regime switch is guarded by a fingerprint over the reservations its period
  // takes, and reconciliation / laundry create reservations — one between the preview and the click made the switch stale (loop t9 E9-1).
  { name: 'vat-regime', testMatch: VAT_STATE_SPECS[0], dependencies: ['support-access'], workers: 1 },
  { name: 'vat-franchise', testMatch: VAT_STATE_SPECS[1], dependencies: ['vat-regime'], workers: 1 },
  { name: 'vat-rate', testMatch: VAT_STATE_SPECS[2], dependencies: ['vat-franchise'], workers: 1 },
];

module.exports = { PROJECTS };
