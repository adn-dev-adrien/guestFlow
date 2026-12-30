/**
 * What every plugin module registered (specs/plugins/plugins-phase-1-sdk.md §3.B). One record per module,
 * filled by `register(ctx)`; the core reads it — the loader to mount and schedule, the event bus to
 * dispatch, the email and SAS builders to merge contributions, the Plugins controller to install and
 * erase. The core never imports a plugin file: it only asks this registry.
 *
 * `isLive(id)` is the single answer to "may this plugin run now": registered (a plugin whose code is
 * not loaded is never live, whatever its row says — specs/plugins/plugin-removal-resilience.md rule 2), installed,
 * active, registered without throwing (rule 4), and allowed by the instance's licence
 * (specs/hosting/control-plane-plans-and-access.md rule 12). `isActive` and `allows` are injectable for tests.
 */

const records = new Map();
let isActiveImpl = (id) => require('../../domains/settings/models/pluginsModel').isActive(id);
let allowsImpl = (id) => require('../../domains/settings/utils/licence').allowsPlugin(id);

function emptyRecord(id) {
  return {
    id,
    failed: null,
    mounts: [],
    routes: [],
    // role → [{ method, re }] allowlist entries (specs/plugins/plugins-phase-2-hosts.md rule 3).
    roleAccess: { reception: [], accountant: [] },
    // [{ method, re }] — refused to a support session (specs/hosting/hosting-h2-account-security.md rule 23).
    secretRoutes: [],
    migrations: [],
    settings: [],
    jobs: [],
    handlers: new Map(),
    emailProviders: [],
    // specs/emails/outside-stay-email-log.md rule 10 (SDK 2.51.0) — kind → async ({ mailKey, to, row }) => void: how this plugin sends one of its recorded e-mails again.
    resendHandlers: new Map(),
    sasProviders: [],
    onInstall: [],
    onBoot: [],
    onActivate: [],
    data: null,
    // specs/plugins/plugins-phase-3a-online-payment.md rules 4, 12.
    paymentProvider: null,
    webhooks: [],
    // specs/plugins/plugins-phase-3b-neat.md rules 1, 12.
    quotePostProcessor: null,
    reservationBlocks: [],
    // specs/plugins/plugins-phase-3c-hourly-resources.md rules 1, 6.
    priceLineContributor: null,
    // specs/pricing/pricing-components.md rules 5, 47 (SDK 2.30.0, plugins-phase-1-sdk rule 54) — the ids of the article families the plugin declared.
    articleFamilies: [],
    sasCommits: [],
    // specs/options/options-resources-ux.md rule 19 (SDK 2.8.0) — (resource, { properties }) → { lines?, footer? } | null.
    resourceCatalogueLines: null,
    // week-weekend-and-print spec rule 28 (SDK 2.38.0) — (body, stored) → [{ field, message }], the checks of the plugin's own resource fields.
    resourceValidator: null,
    // specs/planning/shell-and-home-day-first.md rule 9 — subjects of the home's « À traiter ».
    attention: [],
    // specs/plugins/plugins-phase-0-foundation.md rule 25 — () → null | what the plugin still lacks.
    setupStatus: null,
    // specs/plugins/plugins-list-detail.md rule 10 — () → [{ propertyId, propertyName, value }], the plugin's per-property recap.
    propertyIdentifier: null,
    // specs/platforms/platform-settings-relay-and-review.md rule 8 — [{ key, label }] push toggles (SDK 2.6.0).
    pushChannels: [],
    // specs/plugins/plugins-phase-1-sdk.md rule 67 (SDK 2.58.0) — [{ kind, label, collect }] labels the translation catalogue collects.
    translationSources: [],
    // specs/accounting/reconciliation-assisted-matching.md rule 22 — (rows) → rows, applied to the home's « Échéances » card (SDK 2.9.0).
    paymentDeadlineDecorator: null,
    // specs/guest-app/guest-app.md rules 28-31, 35 (SDK 2.26.0) — the hourly slots of a stay, and the slots a plugin holds.
    resourceScheduler: null,
    resourceHolds: null,
    // specs/pricing/hourly-absences.md rule 16 — `({ startAt, endAt }) => { sessions, orders }`: what the plugin holds booked inside an absence.
    absenceImpact: null,
    // specs/pricing/closures-absences-split.md rule 19 — `{ order, closures, absences, groups }`: the plugin's own words of « Fermetures & absences ».
    absenceWording: null,
    // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 (SDK 2.33.0) — [{ key, label, seed? }]: the activities whose core terms (CGV) a plugin declares.
    termsActivities: [],
    // specs/pricing/pricing-components.md rules 48-49 (SDK 2.30.0) — the ids of the fulfilment adapters, and the slot availability provider.
    articleFulfilments: [],
    slotAvailability: null,
    // Rules 25, 29, 53 of the campaigns spec (SDK 2.33.0) — the outside bookings another plugin may ask for: free slots, a hold, a booking.
    resourceBookingOffer: null,
    // specs/guest-app/guest-app-bath-session-access.md rules 3, 13 (SDK 2.63.0) — `{ urlOf(bookingId), gateSessions({ from, to }) }`: the « Mon bain » app of an outside bath session.
    outsideSessionApp: null,
    // specs/platforms/airbnb-scheduled-messages.md §4.1 — `{ resolve(code), refresh() }` (the stay a platform's confirmation code names) and `{ urlFor(propertyId, code) }` (the guest's link carrying it).
    stayCodeResolver: null,
    stayCodeLink: null,
    // specs/accounting/accounting-receipts-connector.md rule 20 (SDK 2.75.0) — `{ roleLinesOfMonth({ year, month }) }`: the journal of a month as neutral role lines, for the plugins that explain a bank credit.
    accountingJournal: null,
    // the outside-visit spec rule 37 (SDK 2.32.0) — [{ kind, label, list }]: the sale contexts a plugin offers to the « Proposés à l'arrivée » lists.
    suggestionContexts: [],
    // specs/guest-app/guest-app-studio-subject-interface.md rules 1-2 (SDK 2.66.0) — the subjects the plugin declares to the Studio (`ctx.studioSubject`).
    studioSubjects: [],
    // specs/guest-app/guest-app.md rules 35-36 (SDK 2.26.0) — [{ source, paid }]: what a paid basket link does.
    paymentBaskets: [],
    // specs/gift-vouchers/gift-vouchers.md rules 36-42 (SDK 2.33.0) — [{ source, label, apply, held, settle, release }]: the prepaid instruments a plugin keeps the balance of.
    prepaidSources: [],
    // specs/site/promo-codes.md rule 19 (SDK 2.78.0) — [{ kind, label, items }]: what a seller plugin lets a promo code discount, and `{ judge, hold, confirm, release, activeKinds }`: the one plugin that judges the codes.
    promoTargets: [],
    promoCodes: null,
    // specs/plugins/plugins-phase-1-sdk.md rule 48, specs/guest-app/guest-app.md rules 47, 52 (SDK 2.26.0) — [{ key, path, host, handler }]:
    // a web app the plugin serves itself, at a path of its own or on a host of its own.
    webApps: [],
    // specs/resources/resource-booking-pricing-and-invoicing.md rules 1, 14, 20 (SDK 2.25.0) — the instance's invoice issuer (at
    // most one) and a plugin's sales made outside any stay.
    invoiceIssuer: null,
    standaloneSales: null,
    // specs/planning/dashboard-ical-new-reservations.md rule 11 (SDK 2.52.0) — ({ since }) → [NewBookingRow]: the bookings made outside any stay since `since`.
    newBookings: null,
    // specs/resources/outside-booking-fiche-page.md rule 21 (SDK 2.53.0) — `({ date, reception }) => [item]`: what arrives on a day besides the stays. Not read by the home since SDK 2.65.0 (`dayEvents` replaced it).
    dayArrivals: null,
    // specs/planning/dashboard-upcoming-events.md rule 6 (SDK 2.65.0) — `({ from, to, reception }) => [{ key, date, time, kind, done, place, slotKey?, item }]`: what happens to a guest that is not a stay, for the home's « Événements à venir ».
    dayEvents: null,
    // specs/platforms/mail-intake-on-ical-arrival.md rule 8 — `(reservationId) → boolean`: the plugin already speaks of that fiche.
    staySpokenFor: null,
    // specs/options/option-purchase-reminder.md — `({ from, to }) => [{ key, optionId, quantity, date, client, place, url }]`: the option lines the plugin's sessions hold.
    optionPurchases: null,
    // specs/linen/bathrobe-stay-option.md rule 18 (SDK 2.56.0) — `({ from, to }) => [{ date, units, optionId }]`: the pieces of per-person equipment the plugin's sessions hand out each day.
    equipmentHandouts: null,
    // specs/guest-app/guest-app-home-automation.md §4.1 (SDK 2.28.0) — what the house sends (declared by the Sowel connector)
    // and which of it the lodgings use (declared by the guest app).
    homeData: null,
    homeSelection: null,
    // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 18, 23, 28 (SDK 2.29.0) — the bank tranches a plugin
    // adds to the payments ledger, the sums it expects on the bank, and the journal entries it books.
    ledgerBankTranches: null,
    // specs/payments/payment-row-status.md rule 17 — `({ reservationId }) => { rows: { [ledgerKey]: { state, label?, tone? } } }`: what the bank says of the paid rows of the payments ledger.
    ledgerBankStates: null,
    // Rule 9 — `(dayIso) => boolean`, declared with `ledgerBankStates`: whether the plugin follows the bank on that day.
    ledgerBankWatches: null,
    ledgerInvoices: null,
    confirmationAttachments: null,
    incomingPayments: null,
    journalEntries: null,
    journalKinds: [],
    // specs/accounting/finance-internal-cash-and-plugin-activity.md rule 8 (SDK 2.60.0) — `({ from, to, today }) => [card]`: the activity cards a plugin adds beside the logements in the Suivi financier.
    financeActivity: null,
    // specs/clients/client-purchases-and-merge.md rule 17 — `({ clientId, email, emails }) => [entry]`: the purchases of a client the plugin holds; `({ fromId, toId }) => { moved: { label: count } }`: its rows moved to the kept client of a merge.
    clientPurchases: null,
    clientPurchasesAfterOthers: false,
    clientMerge: null,
    // specs/accounting/online-sale-invoices.md rules 12-17 (SDK 2.61.0) — the credits that carry a payment link's money, and the invoice of the sale a link paid.
    paymentCredits: null,
    saleInvoices: null,
    // specs/reservations/domain-privatization.md (SDK 2.41.0) — the seams of a stay that spans several properties.
    stayComposer: null,
    stayHolds: null,
    staySave: null,
    touristTaxSplit: null,
    touristTaxSplitMark: null,
    devisConversion: null,
    // specs/platforms/ical-date-change-auto-approval.md rule 7 (SDK 2.50.0) — [{ platformKey, resolve, updatesAmountsItself }].
    platformLinks: [],
  };
}

function ensure(id) {
  if (!records.has(id)) records.set(id, emptyRecord(id));
  return records.get(id);
}

module.exports = {
  ensure,
  get: (id) => records.get(id) || null,
  all: () => [...records.values()],
  has: (id) => records.has(id),
  // The failed module keeps the URLs it declared, so they answer `404 PLUGIN_INACTIVE` like any
  // inactive plugin (rule 4) instead of falling through to another router; nothing else of it runs.
  markFailed(id, err) {
    const previous = records.get(id);
    const record = emptyRecord(id);
    record.failed = (err && err.message) || String(err);
    if (previous) {
      record.mounts = previous.mounts;
      record.routes = previous.routes;
      record.webhooks = previous.webhooks;
      record.secretRoutes = previous.secretRoutes;
    }
    records.set(id, record);
  },
  discard: (id) => records.delete(id),
  isLive: (id) => {
    const record = records.get(id);
    if (!record) return false;
    if (record.failed) return false;
    return Boolean(isActiveImpl(id)) && allowsImpl(id);
  },
  configure({ isActive, allows } = {}) {
    if (isActive) isActiveImpl = isActive;
    if (allows) allowsImpl = allows;
  },
  reset() {
    records.clear();
    isActiveImpl = (id) => require('../../domains/settings/models/pluginsModel').isActive(id);
    allowsImpl = (id) => require('../../domains/settings/utils/licence').allowsPlugin(id);
  },
};
require('../../domains/settings/ports/pluginHost').wire({ registry: module.exports });
