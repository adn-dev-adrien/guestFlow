// specs/plugins/plugins-phase-4-registry.md rules 51 and 54 (audit r3 N-R3-1, audit r4 N-R4-1) — a plugin whose behaviour
// rests on a hardening of the CORE (the linear e-mail check, the mailbox reader's caps, the Qonto timeout, the scoped
// cancellation retry) asks for the SDK that ships it: a core older than that SDK refuses the package instead of
// running it without the hardening.
//
// The list of relying plugins is DISCOVERED: HARDENINGS maps a core feature, recognised by the call that reaches it,
// to the SDK that shipped it, and every plugin source file is scanned. A new plugin (or a new call) that reaches a
// listed feature without the floor fails here. What it cannot do is know a hardening nobody listed: shipping one
// still means adding a row to HARDENINGS (a reviewer's check), and a module name built at run time is not seen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { readSourceManifest } = require('../shared/pluginManifest');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { satisfies } = require('../shared/semverRange');
const { missingPlugins } = require('../plugins/sdk/testing');

const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');
const HARDENED_AT = '2.15.0';

const HARDENINGS = [
  // specs/platforms/platform-host-statement-and-commission-vat.md rules 5, 20-21 — the platform's tourist-tax mode, which names what the box of a statement means.
  { feature: 'the tourist-tax mode of a platform', sdk: '2.37.0', pattern: /\breservations\.touristTaxMode\b/ },
  { feature: 'linear e-mail check', sdk: HARDENED_AT, pattern: /validateEmail\(/ },
  { feature: 'mailbox reader caps and parser version', sdk: HARDENED_AT, pattern: /\breadMailsFrom\b|\bmanifestVersion\(/ },
  { feature: 'scoped cancellation retry', sdk: HARDENED_AT, pattern: /retryPendingCancellations/ },
  { feature: 'mail cap report and unverifiable-mailbox reading', sdk: '2.16.0', pattern: /\bonCap\b/ },
  { feature: 'internal settings refused by the PUT', sdk: '2.17.0', pattern: /\binternal:\s*true\b/ },
  { feature: 'Qonto request timeout', sdk: HARDENED_AT, pattern: /coreModule\(\s*['"`]qonto['"`]\s*[,)]/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 35 (specs/payments/payment-link-lifecycle.md rule 16).
  { feature: 'payment link lifecycle pass', sdk: '2.18.0', pattern: /\brunLinkLifecycle\b/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 36 (specs/payments/payment-schedule-and-cancellation.md rule 55).
  { feature: 'stored-money split shared with the cancellation', sdk: '2.19.0', pattern: /coreModule\(\s*['"`]storedMoneySplit['"`]/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 37 (specs/tech/reservations-backend-mvc.md rule 13) — audit R20-P1.
  { feature: 'entered-date window', sdk: '2.20.0', pattern: /coreModule\(\s*['"`]stayDates['"`]/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 38 (audit R20, E20-1).
  { feature: 'the stored update body of a reservation', sdk: '2.21.0', pattern: /\breservations\.updateBody\b/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 39 (specs/options/non-card-option-served-persons.md rule 12) — audit R21-P1, C4. The draft
  // that sends `{ optionId, persons }` lives on the client, which this scan skips: `soldOptions` is its server end.
  { feature: 'SAS sale by people served', sdk: '2.21.0', pattern: /\bsoldOptions\b/ },
  // specs/plugins/plugins-phase-4-registry.md rule 54 reading of 2026-11-05 (specs/payments/reservation-refunds.md rule 52) — audit R24 NEW-1.
  { feature: 'take-back refused while a refund needs the money', sdk: '2.21.0', pattern: /\btakeBackRefusal\b/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 40 (specs/site/public-api.md rule 24) — audit R24 public finding 1.
  { feature: 'visitor times judged against the neighbours', sdk: '2.22.0', pattern: /\bstayTimesRefused\b/ },
  // specs/guest-app/guest-app.md rules 28-31, 35 — the hourly slots a plugin schedules or holds through the core.
  { feature: 'resource scheduler and holds', sdk: '2.26.0', pattern: /\b(?:resourceScheduler|resourceHolds)\(/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 47 — the card payment of a plugin's basket and its paid effect.
  { feature: 'payment baskets', sdk: '2.26.0', pattern: /\b(?:paymentBasket\(|core\.payments\b)/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 48 — a web app the plugin serves on its own host or under its own path.
  { feature: 'web apps', sdk: '2.26.0', pattern: /\bctx\.webApp\(/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 41 (specs/accounting/accounting-synthesis.md rules 7-9).
  { feature: 'finance readings of the accounting synthesis', sdk: '2.23.0', pattern: /coreModule\(\s*['"`]financeDashboardModel['"`]/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 42 (specs/payments/mixed-method-payments.md rules 26-28, 32).
  { feature: 'payments split over several methods', sdk: '2.24.0', pattern: /coreModule\(\s*['"`]payment(Tenders|SettlementsModel|SettlementService)['"`]/ },
  // specs/resources/resource-booking-pricing-and-invoicing.md rules 1, 14, 20-21 — the invoice issuer and the sales outside a stay.
  { feature: 'invoice issuer and sales outside a stay', sdk: '2.25.0', pattern: /coreModule\(\s*['"`](invoiceIssuers|standaloneSales)['"`]|ctx\.(invoiceIssuer|standaloneSales)\(/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 50 (specs/pricing/pricing-components.md rules 5, 47) — a pricing family for the Articles head.
  // Loop t1 AS-3 — v4.1.0 (SDK 2.27.0) shipped no `ctx.articleFamily`: the first minor that ships it is 2.30.0 (plugins-phase-1-sdk rule 54).
  { feature: 'article families', sdk: '2.30.0', pattern: /\bctx\.articleFamily\(/ },
  { feature: 'article fulfilment', sdk: '2.30.0', pattern: /\bctx\.articleFulfilment\(/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 56 (specs/guest-app/guest-app.md rule 110 b reading of 2026-11-16, loop t2 AG2-2).
  { feature: 'lines given back by the refund register', sdk: '2.32.0', pattern: /coreModule\(\s*['"`]refundGivenBack['"`]/ },
  { feature: 'slot availability', sdk: '2.30.0', pattern: /\bctx\.slotAvailability\(/ },
  // The campaigns spec rules 25, 29, 53 — the booking offer of the outside bookings, and the prepaid source's optional `unused` call (SDK 2.33.0, unreleased with the rest of 2.33.0).
  { feature: 'resource booking offer', sdk: '2.33.0', pattern: /\bctx\.resourceBookingOffer\(|\bctx\.core\.resourceBookingOffer\(/ },
  // specs/guest-app/guest-app-bath-session-access.md rules 3, 13 — the « Mon bain » app of an outside bath session.
  { feature: 'outside session app', sdk: '2.63.0', pattern: /\bctx\.outsideSessionApp\(|\bctx\.core\.outsideSessionApp\(/ },
  // specs/guest-app/guest-app-demo-mode.md rule 30 — the extension quote of a fictitious session (the demo of « Mon bain »): `extendQuote({ session, now })`.
  { feature: 'extension quote of a fictitious session', sdk: '2.64.0', pattern: /\bextendQuote\(\s*guest\.demo\b/ },
  // specs/planning/dashboard-upcoming-events.md rule 6 — the events a plugin brings to the home's « Événements à venir ».
  { feature: 'day events on the home', sdk: '2.65.0', pattern: /\bctx\.dayEvents\(/ },
  // specs/guest-app/guest-app-studio-subject-interface.md rules 1-2 — a subject of the Studio, declared with `ctx.studioSubject(declaration)`.
  { feature: 'studio subject', sdk: '2.66.0', pattern: /\bctx\.studioSubject\(/ },
  // specs/reservations/composed-stay-guest-lifecycle.md rule 4 — the price a stay-wide article is billed at on a composed stay (`arrivalTimeChange.stayWidePrices`).
  { feature: 'stay-wide prices of a composed stay', sdk: '2.67.0', pattern: /\bstayWidePrices\(/ },
  // Audit plugins-misc-4 — the core writes the history line of the home actions (« Reçue », « Pas de caution », « CB / Chèque », « Liquide ») inside
  // `settleCaution` / `settleArrivalComplement` (`traceSettledMarks`, 2.70.0); a plugin that advertises them on an older core leaves no line.
  { feature: 'history line of the settled arrival marks', sdk: '2.70.0', pattern: /\bsettle(?:Caution|ArrivalComplement)\(/ },
  // Audit plugins-misc-4 — the core reads `staySave.propertyIds` (every property of a composed stay judged by the devis guard) and
  // `composedStay.undiscountedNights` (the part a « Remise % » never touches); on an older core the plugin's card and the stored total disagree.
  { feature: 'composed-stay hooks read by the core', sdk: '2.70.0', pattern: /\bundiscountedNights\b|\bpropertyIds:\s*staySave\.propertyIds\b/ },
  // specs/emails/guest-email-texts-made-simple.md rule 58 (loop 2 round 2, emails-c1) — the one-line address a session mail prints: a plugin that calls it on an older core throws.
  { feature: 'one-line address of the session mails', sdk: '2.71.0', pattern: /\boneLineAddress\(/ },
  // specs/resources/outside-booking-client-record.md rule 12 — `clients.findOrCreate(…, { fillEmpty })` completes the record it reuses; an older core ignores the option and leaves the reused record as it was.
  { feature: 'a reused client completed by findOrCreate', sdk: '2.72.0', pattern: /\bfillEmpty:\s*true\b/ },
  // specs/emails/stay-confirmation-calendar-invitation.md rules 9-10 — `ctx.mail.sentCount` and the cancel of a session's calendar event (`cancel: true` on `sendTemplate`'s invitation): an older core has neither.
  { feature: 'sent count of a mail and the calendar cancel of a session', sdk: '2.73.0', pattern: /\bmail\.sentCount\(|\bsentCount:\s*\(mailKey\)\s*=>\s*ctx\.mail\.sentCount|\bcancel:\s*true,\s*\n\s*confirmationMailKey/ },
  // specs/guest-app/guest-app-link-email.md rules 1-2, 7 — the stay's « Lien de l’application » e-mail, sent and logged by the core.
  { feature: 'stay app-link e-mail', sdk: '2.74.0', pattern: /coreModule\(\s*['"`]guestAppLinkMail['"`]/ },
  // specs/accounting/accounting-receipts-connector.md rules 3, 20 — the signed-connector guard, the accounting journal handed out by `ctx.core.accountingJournal()`, and a public mount under /connector/.
  { feature: 'signed connector guard and accounting journal', sdk: '2.75.0', pattern: /\.middleware\.signedConnector\b|\bctx\.accountingJournal\(|\bctx\.core\.accountingJournal\(|ctx\.mount\(\s*['"`]\/connector\// },
  // specs/resources/resource-ignition-and-session-push.md rules 10-13 — the core's scheduled-push pass (send once, no flood after a restart) handed to plugins.
  { feature: 'scheduled push pass', sdk: '2.76.0', pattern: /coreModule\(\s*['"`]scheduledPushPass['"`]/ },
  // specs/settings/property-display-order.md rule 1 — the logements' display rank, `properties.sortOrder`: an older core has no such column.
  { feature: 'display order of the logements', sdk: '2.77.0', pattern: /ORDER BY sortOrder\b/ },
  // specs/site/promo-codes.md rule 19 — the promo codes a seller asks for (judge, hold, confirm, release), whichever plugin judges them.
  { feature: 'promo codes seam', sdk: '2.78.0', pattern: /coreModule\(\s*['"`]promoCodes['"`]/ },
  { feature: 'promo target / promo codes declaration', sdk: '2.78.0', pattern: /ctx\.promo(?:Target|Codes)\(/ },
  // specs/planning/dashboard-events-fiche-and-sas.md rule 5 — a home event carries the `sas` state of its tile's button.
  { feature: 'sas state of a home event', sdk: '2.68.0', pattern: /\bsas:\s*\{\s*side:/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 53 (specs/pricing/pricing-components.md rule 38) — the shared money helpers.
  { feature: 'shared money helpers', sdk: '2.31.0', pattern: /coreModule\(\s*['"`]money['"`]/ },
  // specs/sas/outside-booking-sas.md rules 36-37 (SDK 2.32.0) — the generic suggested-articles lists and their sale contexts.
  { feature: 'suggestion contexts and the sale with no stay', sdk: '2.32.0', pattern: /\bctx\.suggestionContexts\(|coreModule\(\s*['"`](suggestedArticles|standaloneSale|standaloneSaleLinks)['"`]/ },
  { feature: 'sale events', sdk: '2.30.0', pattern: /['"]extraSale\.(sold|lineMoved|lineCancelled|refundOwed)['"]/ },
  // specs/plugins/plugins-phase-1-sdk.md rule 51.
  { feature: 'ledger bank tranches, incoming payments and journal entries', sdk: '2.29.0', pattern: /\bctx\.(?:ledgerBankTranches|incomingPayments|journalEntries)\(|coreModule\(\s*['"`]journalEntries['"`]/ },
  // specs/accounting/finance-internal-cash-and-plugin-activity.md rule 8 — the activity cards a plugin adds to the Suivi financier.
  { feature: 'finance activity cards', sdk: '2.60.0', pattern: /\bctx\.financeActivity\(/ },
  // specs/gift-vouchers/gift-vouchers.md §4.1 — the public key guard, the signed proof of work and the e-mail outside a stay, shared by plugins.
  { feature: 'public API guard chain', sdk: '2.33.0', pattern: /\.middleware\.(?:publicApi|requirePublicApiKey|visitorContext)\b/ },
  { feature: 'shared proof of work', sdk: '2.33.0', pattern: /\.proofOfWork\b/ },
  // specs/site/site-outside-resource-booking.md rule 8 — one proof-of-work guard and one spent store for every public form.
  { feature: 'one proof-of-work guard for every public form', sdk: '2.35.0', pattern: /\.proofGuard\b/ },
  // specs/gift-vouchers/gift-vouchers.md rules 16-17 — a payment link with no stay, settled by the plugin that minted it.
  { feature: 'payment link with no stay', sdk: '2.33.0', pattern: /\bpayments\.saleLink\b/ },
  { feature: 'prepaid instruments', sdk: '2.33.0', pattern: /\bctx\.prepaid\(/ },
  { feature: 'e-mail outside a stay', sdk: '2.33.0', pattern: /\bctx\.mail\.send\(/ },
];

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'client' || entry.name === 'tests') continue;
      out.push(...sourceFiles(full));
    } else if (/\.js$/.test(entry.name)) out.push(full);
  }
  return out;
}

const hardeningsIn = (text) => HARDENINGS.filter((h) => h.pattern.test(text));

const relying = new Map();
for (const entry of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
  if (!entry.isDirectory() || !fs.existsSync(path.join(PLUGINS_DIR, entry.name, 'manifest.json'))) continue;
  const text = sourceFiles(path.join(PLUGINS_DIR, entry.name)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const hits = hardeningsIn(text);
  if (hits.length) relying.set(entry.name, hits);
}

test('rule 51: the SDK that ships the hardenings is at least 2.15.0', () => {
  assert.ok(satisfies(SDK_VERSION, `>=${HARDENED_AT}`), SDK_VERSION);
});

test('rule 54: the discovery sees double quotes, a destructured readMailsFrom and a spread-out coreModule call', () => {
  const features = (text) => hardeningsIn(text).map((h) => h.feature);
  assert.ok(features('sdk.coreModule("qonto").qontoService').includes('Qonto request timeout'));
  assert.ok(features("sdk.coreModule(\n  `qonto`,\n)").includes('Qonto request timeout'));
  assert.ok(features('const { readMailsFrom } = sdk.mailbox;\nawait readMailsFrom({});').includes('mailbox reader caps and parser version'));
  assert.deepEqual(features('sdk.coreModule("dateFr")'), []);
});

test('rule 50: ctx.articleFamily forces the 2.30.0 floor, so a plugin declaring ^2.26.0 and calling it is refused', () => {
  const [hit] = hardeningsIn("ctx.articleFamily('hourly', family);");
  assert.equal(hit.feature, 'article families');
  const [major, minor] = hit.sdk.split('.').map(Number);
  assert.equal(satisfies(`${major}.${minor - 1}.0`, '^2.26.0'), true, 'a ^2.26.0 manifest would load on the SDK before it');
  assert.equal(satisfies(SDK_VERSION, `>=${hit.sdk}`), true);
});

test('rule 54: the discovery finds the plugins audit r3 and r4 named', () => {
  const named = ['website-booking', 'booking-intake', 'airbnb-intake', 'gites-de-france-intake', 'online-payment'];
  for (const id of named) {
    if (missingPlugins([id]).length) continue;
    assert.ok(relying.has(id), `${id} is not discovered as relying on a core hardening`);
  }
});

for (const [id, hits] of relying) {
  test(`rule 54: ${id} refuses a core whose SDK predates ${hits.map((h) => h.feature).join(', ')}, and loads on this one`, () => {
    const m = readSourceManifest(id);
    for (const h of hits) {
      const [major, minor] = h.sdk.split('.').map(Number);
      const before = `${major}.${minor - 1}.0`;
      assert.equal(satisfies(before, m.sdk), false, `${id} ${m.sdk} still loads on SDK ${before} (${h.feature})`);
    }
    // « This one » is the running SDK. The floor may sit above the newest hardening: a plugin can need a later
    // SDK for another reason (website-booking 1.8.12 reads `publicCatalogProjection`, SDK 2.26.0).
    assert.ok(satisfies(SDK_VERSION, m.sdk), `${id} ${m.sdk} refuses SDK ${SDK_VERSION}`);
    assert.ok((m.changelog[m.version] || []).some((line) => /SDK 2\.\d+/.test(line)), `${id} ${m.version} names its SDK`);
  });
}

// specs/plugins/plugins-phase-1-sdk.md rule 52 (SDK 2.30.0) — declaring a fulfilment adapter or a slot availability provider asks for the 2.30.0 floor.
test('rule 52: ctx.articleFulfilment and ctx.slotAvailability force the 2.30.0 floor', () => {
  assert.equal(hardeningsIn("ctx.articleFulfilment('hourly-slot', adapter);")[0].sdk, '2.30.0');
  assert.equal(hardeningsIn('ctx.slotAvailability(provider);')[0].sdk, '2.30.0');
});
