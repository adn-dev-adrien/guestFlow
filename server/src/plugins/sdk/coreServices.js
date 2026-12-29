/**
 * `ctx.core` — the ONLY core services a plugin may call (specs/plugins/plugins-phase-1-sdk.md rule 11). A
 * plugin needing more asks for it here, in one reviewed place, instead of requiring a core file.
 * Requires are lazy: the plugins register while the core is still booting.
 */

const lazy = (path) => () => require(path);
const { validSas } = require('../../domains/reservations/utils/dayEvents');
const reservations = lazy('../../domains/reservations/models/reservationsModel');
const settings = lazy('../../domains/settings/models/settingsModel');
const textFormatters = lazy('../../shared/textFormatters');
const pushService = lazy('../../domains/emails/utils/pushService');
const reservationsController = lazy('../../domains/reservations/controllers/reservationsController');
const updateBody = lazy('../../domains/reservations/utils/reservationUpdateBody');
const reservationHelpers = lazy('../../domains/pricing/utils/reservationHelpers');
const bedDistribution = lazy('../../domains/reservations/utils/bedDistribution');
const platformCommission = lazy('../../domains/reservations/utils/platformCommission');
const clients = lazy('../../domains/clients/models/clientsModel');
const database = lazy('../../database');
const pricing = lazy('../../domains/pricing/utils/pricing');
const clientValidation = lazy('../../domains/clients/utils/clientValidation');
const registry = lazy('./registry');
const basketPayments = lazy('../../domains/payments/utils/basketPayments');
const platformIntakePort = lazy('../../domains/calendar/utils/platformIntakePort');
const extraSalesModel = lazy('../../domains/reservations/models/extraSalesModel');
const platformTaxMode = lazy('../../domains/catalogue/utils/platformTaxMode');

// SDK 2.81.0 (specs/tech/architecture-boundaries.md rule 7) — the writes a plugin asks of the core, each implemented by the owner of the
// table and bound to the handle the plugin passes first (its transaction, a test's database, a transient demo copy). No service opens
// a transaction of its own: it runs inside the caller's.
// A caller that holds no handle of its own writes on the core's.
const reservationWrites = (db) => require('../../domains/reservations/models/reservationWritesModel').create(db || database());
const clientWrites = (db) => require('../../domains/clients/models/clientsWritesModel').create(db || database());
const catalogueWrites = (db) => require('../../domains/catalogue/models/catalogueWritesModel').create(db || database());
const platformWrites = (db) => require('../../domains/calendar/models/platformsWritesModel').create(db || database());
const legacySettingsWrites = (db) => require('../../domains/settings/models/settingsLegacyColumnsModel').create(db || database());

// specs/platforms/gites-de-france-mail-intake.md §4.1 — a plugin changes a reservation the way the operator's
// « Enregistrer » does: the stored state rebuilt as the fiche's PUT body, the patch on top, then the very
// same update path (validation, pricing, history, `reservation.updated`). Only for a stay that has not
// started: past and ongoing stays stay the operator's. `label` adds one history line naming the source.
//
// `client` (SDK 2.7.0, specs/platforms/airbnb-mail-intake.md rule 21): the guest's client, found by e-mail or created,
// and set as the fiche's client — in ONE transaction with the update, so a fiche the core refuses leaves no
// client behind holding a guest's personal data. The result then carries `clientId`.
const ROLLBACK = Symbol('rollback');

const autoEnabledOptionIds = () => new Set(database().prepare('SELECT id FROM read_options WHERE COALESCE(autoEnabled, 0) = 1').all().map((o) => o.id));

// SDK 2.21.0 (specs/plugins/plugins-phase-1-sdk.md rule 38) — the body `update` spreads a patch over, for a plugin that
// rewrites one of its lists (`options`, `customOptions`, `resources`): it starts from these lines, so a field the
// fiche's save carries (a planning card's `cardOccurrences` and `cardPersons`) is never dropped by a copy.
function storedUpdateBody(id) {
  const current = reservations().getByIdWithDetails(Number(id));
  if (!current || current.kind !== 'reservation') return null;
  return updateBody().toUpdateBody(current, autoEnabledOptionIds());
}

// specs/pricing/pricing-components.md rule 71 — the patch of an intake is read as the payload of the platform booking port
// (`utils/platformIntakePort.js`) and saved from it; the future `reservations.fromPlatform` calls the same save.
function savePlatformIntake(id, intake, label) {
  const current = reservations().getByIdWithDetails(Number(id));
  if (!current || current.kind !== 'reservation') return { status: 404, body: { error: 'Réservation introuvable' } };
  if (platformIntakePort().isIntakeOnStartedStay(current.startDate, reservationHelpers().getTodayIsoDate())) {
    return { status: 409, body: { error: 'Séjour commencé ou passé', code: 'PAST_RESERVATION' } };
  }
  const body = { ...updateBody().toUpdateBody(current, autoEnabledOptionIds()), ...platformIntakePort().toUpdatePatch(intake) };
  const result = reservationsController().performUpdate(Number(id), body);
  if (result.status === 200) {
    // Rule 17 — the moment of each line the intake wrote is declared, not guessed later: inside the platform price, or collected on arrival.
    extraSalesModel().stampIntakeLines(Number(id), current.platform, new Date().toISOString());
    if (label) reservations().addHistoryEntry(Number(id), 'update', [{ field: 'source', label: 'Origine', from: null, to: String(label) }]);
  }
  return result;
}

// specs/plugins/plugins-phase-1-sdk.md rule 28 — a plugin's client goes through the same
// validation as the client dialog: one e-mail address, a phone number of a sane shape.
const invalidClient = (message) => Object.assign(new Error(message), { code: 'INVALID_CLIENT' });
function assertValidClient(payload) {
  const message = clientValidation().validateClientPayload(payload);
  if (message) throw invalidClient(message);
}

// SDK 2.30.0 (specs/pricing/pricing-components.md rule 71) — `reservations.fromPlatform(id, intake, { label, client, reuseByEmail })`: the
// platform booking port. `intake` is the port's payload (`utils/platformIntakePort.js`): platform, number, stay, party, beds, money,
// notes and the lines with the moment each is collected. `update` is the same save fed with a patch.
// `reuseByEmail: false` — the mail the client comes from is not proven (specs/platforms/gites-de-france-mail-intake.md
// rule 26): an address typed by an unverified sender never attaches a stay to a client who already holds it.
const PLATFORM_ORIGIN = 'Saisie depuis une plateforme';
function fromPlatform(id, intake, { label, client, reuseByEmail = true } = {}) {
  if (!client) return savePlatformIntake(id, intake, label);
  let result = null;
  try {
    database().transaction(() => {
      const own = findOrCreateClient(client, { reuseByEmail, source: { type: 'label', label: label || PLATFORM_ORIGIN } });
      result = { ...savePlatformIntake(id, { ...intake, rest: { ...(intake && intake.rest), clientId: own.id } }, label), clientId: own.id };
      if (result.status !== 200) throw ROLLBACK;
    })();
  } catch (err) {
    if (err && err.code === 'INVALID_CLIENT') return { status: 400, body: { error: err.message, code: 'INVALID_CLIENT' } };
    if (err !== ROLLBACK) throw err;
    delete result.clientId;
  }
  return result;
}

// A patch is read as the port's payload, and saved from it.
function updateReservation(id, patch, options = {}) {
  const current = reservations().getByIdWithDetails(Number(id));
  return fromPlatform(id, platformIntakePort().toPlatformIntake(patch, { platform: current ? current.platform : undefined }), options);
}

function suggestBeds(propertyId, { adults, children, teens }) {
  const beds = reservations().getPropertyBeds(Number(propertyId)) || {};
  return bedDistribution().suggestBedDistribution({
    adults, children, teens, maxSingleBeds: beds.singleBeds, maxDoubleBeds: beds.doubleBeds,
  });
}

// `fillEmpty` (SDK 2.72.0) — a reused record is completed from the payload: its empty phone and language are filled, and with `rename`
// the first / last name typed replace the record's when they differ (case and accents ignored); nothing else is written. `source`
// is the origin the client's history prints (`{ type: 'online', resource, channel }`). `address` (`{ street, postcode, city }`, session-booking-billing-address
// rule 6) is the billing address the guest typed: a new record carries it, a reused one (with `fillEmpty`) has its own REPLACED by it.
function findOrCreateClient(payload, {
  reuseByEmail = true, fillEmpty = false, rename = false, source, address = null,
} = {}) {
  assertValidClient(payload);
  const found = reuseByEmail && clients().findByEmail(payload.email);
  if (!found) {
    const typed = address ? { street: address.street, postalCode: address.postcode, city: address.city } : {};
    return clients().insert({ ...payload, ...typed }, source ? { source } : undefined);
  }
  return fillEmpty ? clients().fillEmpty(found.id, payload, { source, rename, address }) : found;
}

// specs/platforms/booking-extranet-intake.md §4.1 — a patch on a client, through the same normalisation as the
// client dialog: the stored fields underneath, the patch on top (an update writes every field).
// Rule 17 of specs/resources/outside-booking-client-record.md — `source` is the origin the client's history prints (`{ type: 'label', label }`); a platform intake
// that gives none is « Saisie depuis une plateforme ».
function updateClient(id, patch, { source = { type: 'label', label: PLATFORM_ORIGIN } } = {}) {
  const current = clients().findById(Number(id));
  if (!current) return null;
  assertValidClient(patch);
  return clients().update(Number(id), { ...current, ...patch }, { source });
}

// SDK 2.26.0 (specs/guest-app/guest-app.md rules 28-31) — the scheduler a live plugin declared, or null: without it nothing
// sells an hourly slot outside the fiche.
function resourceScheduler() {
  const record = registry().all().find((r) => r.resourceScheduler && registry().isLive(r.id));
  return record ? record.resourceScheduler : null;
}

// SDK 2.30.0 (specs/pricing/pricing-components.md rule 48) — the slot availability provider a live plugin declared, or null.
function slotAvailability() {
  const record = registry().all().find((r) => r.slotAvailability && registry().isLive(r.id));
  return record ? record.slotAvailability : null;
}

// specs/pricing/hourly-absences.md rule 16 — every live plugin's bookings inside an absence; one that fails contributes nothing.
function absenceImpact(range) {
  const merged = { sessions: [], orders: [], effects: [] };
  registry().all()
    .filter((r) => r.absenceImpact && registry().isLive(r.id))
    .forEach((r) => {
      try {
        const found = r.absenceImpact(range) || {};
        merged.sessions.push(...(found.sessions || []));
        merged.orders.push(...(found.orders || []));
        merged.effects.push(...(found.effects || []));
      } catch (err) {
        console.error(`[plugin:${r.id}] absence impact failed`, err);
      }
    });
  return merged;
}

// specs/pricing/closures-absences-split.md rule 19 — the live plugins' words, in their own `order`; `listed`: a live plugin answers « what is booked inside an absence ».
function absenceWording() {
  const live = registry().all().filter((r) => registry().isLive(r.id));
  const mine = live.filter((r) => r.absenceWording).sort((a, b) => (a.absenceWording.order || 0) - (b.absenceWording.order || 0) || a.id.localeCompare(b.id));
  const lines = (section, key) => mine.flatMap((r) => (r.absenceWording[section] || {})[key] || []);
  return {
    listed: live.some((r) => r.absenceImpact),
    closures: { stops: lines('closures', 'stops'), goes: lines('closures', 'goes') },
    absences: { stops: lines('absences', 'stops'), goes: lines('absences', 'goes'), purposes: lines('absences', 'purposes') },
    groups: Object.assign({}, ...mine.map((r) => r.absenceWording.groups || {})),
  };
}

// SDK 2.33.0 (rules 25, 29, 53 of the campaigns spec) — the outside-booking offer a live plugin declared, or null: without it no plugin can book an outside session.
function resourceBookingOffer() {
  const record = registry().all().find((r) => r.resourceBookingOffer && registry().isLive(r.id));
  return record ? record.resourceBookingOffer : null;
}

// SDK 2.63.0 (specs/guest-app/guest-app-bath-session-access.md rules 3, 13) — the « Mon bain » provider a live plugin declared, or null.
function outsideSessionApp() {
  const record = registry().all().find((r) => r.outsideSessionApp && registry().isLive(r.id));
  return record ? record.outsideSessionApp : null;
}

// SDK 2.94.0 (specs/platforms/airbnb-scheduled-messages.md §4.1) — the stay code resolver and the code link a live plugin declared, or null.
function stayCodeResolver() {
  const record = registry().all().find((r) => r.stayCodeResolver && registry().isLive(r.id));
  return record ? record.stayCodeResolver : null;
}
function stayCodeLink() {
  const record = registry().all().find((r) => r.stayCodeLink && registry().isLive(r.id));
  return record ? record.stayCodeLink : null;
}

// SDK 2.75.0 (specs/accounting/accounting-receipts-connector.md rule 20) — the accounting journal a live plugin declared, or null.
function accountingJournal() {
  const record = registry().all().find((r) => r.accountingJournal && registry().isLive(r.id));
  return record ? record.accountingJournal : null;
}

// SDK 2.26.0 (specs/guest-app/guest-app.md rule 35) — every slot the live plugins hold on a resource between two dates. A
// source that fails holds nothing: the planning keeps working, and the commit re-checks the slot anyway.
function resourceHolds({ resourceId, from, to }) {
  return registry().all()
    .filter((r) => r.resourceHolds && registry().isLive(r.id))
    .flatMap((r) => {
      try {
        const held = r.resourceHolds({ resourceId: Number(resourceId), from, to });
        return Array.isArray(held) ? held : [];
      } catch (err) {
        console.error(`[plugin:${r.id}] resource holds failed:`, err && err.message); // eslint-disable-line no-console
        return [];
      }
    });
}

// SDK 2.65.0 (specs/planning/dashboard-upcoming-events.md rule 6) — the events every live plugin brings to the home between two dates, each
// tagged with its `pluginId`. A source that fails, or an entry that is not an event, contributes nothing: the home keeps loading.
// SDK 2.68.0 (specs/planning/dashboard-events-fiche-and-sas.md rule 5) — an event may carry `sas: { side, done, lock }`, the state of its tile's SAS button; a malformed one is dropped, the event stays.
const DAY_EVENT_KINDS = new Set(['departure', 'arrival', 'session']);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function dayEvents({ from, to, reception = false }) {
  return registry().all()
    .filter((r) => r.dayEvents && registry().isLive(r.id))
    .flatMap((r) => {
      try {
        const list = r.dayEvents({ from, to, reception });
        return (Array.isArray(list) ? list : [])
          .filter((event) => event && event.key && DAY_EVENT_KINDS.has(event.kind) && ISO_DAY.test(String(event.date)))
          .map(({ sas, ...event }) => ({ ...event, pluginId: r.id, ...(validSas(sas) && { sas: validSas(sas) }) }));
      } catch (err) {
        console.error(`[plugin:${r.id}] day events failed:`, err && err.message); // eslint-disable-line no-console
        return [];
      }
    });
}

// specs/options/option-purchase-reminder.md — the option lines every live plugin's sessions hold between two days, each tagged with its plugin as `source`.
function optionPurchases({ from, to }) {
  return registry().all()
    .filter((r) => r.optionPurchases && registry().isLive(r.id))
    .flatMap((r) => {
      try {
        return r.optionPurchases({ from, to }).map((line) => ({ ...line, source: r.id }));
      } catch (err) {
        console.error(`[plugin:${r.id}] option purchases failed:`, err && err.message); // eslint-disable-line no-console
        return [];
      }
    });
}

// SDK 2.28.0 (specs/guest-app/guest-app-home-automation.md §4.1) — the live connector's home data, or null: without it the guest
// app shows no « Domotique » page.
function homeData() {
  const record = registry().all().find((r) => r.homeData && registry().isLive(r.id));
  return record ? record.homeData : null;
}

// SDK 2.28.0 (rule 4) — the readings the lodgings use. No live declarer, or one that fails → nothing is asked for.
function homeSelection() {
  const record = registry().all().find((r) => r.homeSelection && registry().isLive(r.id));
  if (!record) return [];
  try {
    const list = record.homeSelection();
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.error(`[plugin:${record.id}] home selection failed:`, err && err.message); // eslint-disable-line no-console
    return [];
  }
}

// SDK 2.66.0 (specs/guest-app/guest-app-studio-subject-interface.md rule 1) — the Studio's subjects whose owner is live: the core's and every live plugin's.
const studioSubjects = Object.freeze({
  list: () => require('./studioSubjects').listLive(),
  get: (type) => require('./studioSubjects').get(type),
  declared: (type) => require('./studioSubjects').declared(type),
});

module.exports = Object.freeze({
  reservations: Object.freeze({
    getByIdWithDetails: (id) => reservations().getByIdWithDetails(id),
    update: updateReservation,
    fromPlatform,
    updateBody: storedUpdateBody,
    // specs/guest-app/guest-app-baby-bed-offer.md rules 2, 4, 5 — the facts the cot offer is judged on (`{ babies, babyBeds, started, cotsFree, sellsCots, unitCents }`, null without a live
    // reservation) and `count` more cots through the fiche's own save; a refusal is returned (`{ status, body }`), never thrown.
    babyBedFacts: (reservationId) => require('../../domains/reservations/utils/babyBedOffer').facts(reservationId),
    addBabyBeds: (reservationId, count, historyLabel) => require('../../domains/reservations/utils/babyBedOffer').add(reservationId, count, { label: historyLabel }),
    suggestBeds,
    // specs/platforms/grouped-platform-listings.md rule 22 — whether the stored fiche is a stay a plugin composes from several properties (an intake leaves its per-property lines alone).
    composesStay: (reservationId) => require('../../domains/catalogue/utils/stayComposers').composes(database(), reservationId),
    // specs/guest-app/guest-app-party-and-beds.md rules 1-8 — the travellers a guest adds: `travellersFacts(id, add?)` (the counts, the capacity left and, with `add` = `{ adults, teens, children, babies }`,
    // the server's quote of the whole stay or the capacity refusal; null without a live reservation) and `addTravellers(id, add, { label, paid, acceptedTotalCents })` through the fiche's own save
    // (`paid` = `{ amountCents, paidDate }` books a card payment as the arrival complement paid); a refusal is returned (`{ status, body }`), never thrown.
    travellersFacts: (reservationId, add) => require('../../domains/reservations/utils/travellersOffer').facts(reservationId, add),
    addTravellers: (reservationId, add, options) => require('../../domains/reservations/utils/travellersOffer').add(reservationId, add, options),
    // specs/guest-app/guest-app-party-and-beds.md section D — the overflow lodging offered with the addition: `overflowFacts(id, { overflowPropertyId, add?, persons? })` (free on every night of the
    // stay? and, with `add` and `persons`, the main supplement for the travellers left + the overflow lodging's price) and `bookOverflow(id, { overflowPropertyId, add, persons, label, paid, acceptedTotalCents })`
    // (the main travellers and a linked reservation of the overflow lodging, in one transaction; `emit()` sends `reservation.created` once the caller's transaction committed). Refusals are returned.
    overflowFacts: (reservationId, options) => require('../../domains/reservations/utils/overflowOffer').facts(reservationId, options),
    bookOverflow: (reservationId, options) => require('../../domains/reservations/utils/overflowOffer').book(reservationId, options),
    // specs/guest-app/guest-app-party-and-beds.md rule 24 — the bed counts of a bed plan the guest validated (`{ singleBeds, doubleBeds }`), through the fiche's own save; a refusal is
    // returned (`{ status, body }`), never thrown. `changed: false` when the stay already holds those counts.
    setBedsFromPlan: (reservationId, counts, historyLabel) => require('../../domains/reservations/utils/bedsFromPlan').set(reservationId, counts, { label: historyLabel }),
    // SDK 2.50.0 (specs/platforms/ical-date-change-auto-approval.md rule 12) — the platform page was read and the fiche already holds its amounts: the stay's « Montants à mettre à jour » closes.
    platformAmountsChecked: (reservationId) => require('../../domains/calendar/models/icalDateDriftModel').markAmountsUpdated(Number(reservationId)),
    platformCommission: (figures) => (figures && figures.basis === 'rentOnly' ? platformCommission().commissionOf(figures) : platformCommission().statementCommission(figures)),
    // specs/tourist-tax/per-platform-tourist-tax-three-way.md — true in the `platform` mode only: the platform charges
    // the tax and remits it to the commune itself, so its payout leaves it out.
    // SDK 2.37.0 (specs/platforms/platform-host-statement-and-commission-vat.md rules 5, 8) — the platform's tourist-tax mode, `'platform'` (the platform kept it,
    // out of the books) | `'platform_reversed'` (paid with the transfer) | `'owner'` (collected on arrival): what the box of its statement means.
    // `platformCommission(figures)` takes the platform's key with the figures and adds the box to the host amount only in the middle mode.
    touristTaxMode: (propertyId, platformKey) => platformTaxMode().touristTaxModeOf(database(), platformKey),
    platformWithholdsTouristTax: (propertyId, platformKey) => pricing().isPlatformCollectingTouristTax(database(), propertyId, platformKey)
      && !pricing().isTouristTaxRemittedByOwner(database(), propertyId, platformKey),
    // SDK 2.81.0 — `(db, ...)`: website-booking marks a quote as a public request and records where the guest came from.
    setPublicOrigin: (db, reservationId, publicToken) => reservationWrites(db).setPublicOrigin(reservationId, publicToken),
    setAttribution: (db, reservationId, attribution) => reservationWrites(db).setAttribution(reservationId, attribution),
    // domain-privatization: the fiche's own bed counts, summed over the included properties.
    setBedCounts: (db, reservationId, counts) => reservationWrites(db).setBedCounts(reservationId, counts),
    // online-payment: the platform payout and commission of a stay, set or put back by the bank reconciliation.
    // The payment allocations of the stay follow the write, as they did when the plugin went through `updatePaymentField`.
    setPlatformPayout: (db, reservationId, payout, commission) => {
      reservationWrites(db).setPlatformPayout(reservationId, payout, commission);
      require('../../domains/payments/utils/paymentAllocationsSync').syncStay(db || database(), reservationId);
    },
    // guest-app: one history line (`changes` = `[{ field, label, from, to }]`).
    addHistory: (db, reservationId, eventType, changes) => reservationWrites(db).addHistory(reservationId, eventType, changes),
    // hourly-resources: the sessions (JSON text) of a resource line, or of a resource's lines as a whole.
    setSessionsOfLine: (db, target, sessions) => reservationWrites(db).setSessionsOfLine(target, sessions),
    replaceSessionsOfResource: (db, reservationId, resourceId, sessions) => reservationWrites(db).replaceSessionsOfResource(reservationId, resourceId, sessions),
    // guest-app demo: the fictitious stay and its nights, written in the caller's transaction (always rolled back by it).
    insertDemoStay: (db, stay) => reservationWrites(db).insertDemoStay(stay),
  }),
  clients: Object.freeze({
    findOrCreate: findOrCreateClient,
    update: updateClient,
    insertDemoClient: (db, client) => clientWrites(db).insertDemoClient(client),
    // stay-invoices: the Qonto client made for a guest, written once by the owner of `clients`.
    setQontoClientId: (db, clientId, qontoClientId) => clientWrites(db).setQontoClientId(clientId, qontoClientId),
  }),
  // SDK 2.81.0 — `(db, ...)`: what a plugin that owns a catalogue column or a tagged option asks of the catalogue's owner.
  catalogue: Object.freeze({
    insertTaggedOption: (db, option) => catalogueWrites(db).insertTaggedOption(option),
    resetTariffRecipeLinks: (db) => catalogueWrites(db).resetTariffRecipeLinks(),
    setExtraGuestConfig: (db, propertyId, config) => catalogueWrites(db).setExtraGuestConfig(propertyId, config),
    clearSeasonRanges: (db, propertyId, ruleId) => catalogueWrites(db).clearSeasonRanges(propertyId, ruleId),
  }),
  platforms: Object.freeze({
    clearCommissionAccounting: (db) => platformWrites(db).clearCommissionAccounting(),
  }),
  settings: Object.freeze({
    // SDK 2.81.0 — the legacy `app_settings` columns of a plugin's former settings, put back to `{ column: value }` at its erasure.
    resetLegacyColumns: (db, values) => legacySettingsWrites(db).resetLegacyColumns(values),
    companyAddress: () => String(settings().read().companyAddress || ''),
    publicUrl: () => settings().publicUrl(),
    // The mailbox GuestFlow sends from, for a plugin that reads it (same account, IMAP side).
    mailbox: () => {
      const smtp = settings().decryptedSmtpSettings();
      return { host: smtp.host, user: smtp.user, password: smtp.passwordDecryptFailed ? '' : smtp.password };
    },
  }),
  push: Object.freeze({
    sendToUser: (userId, payload) => pushService().sendToUser(userId, payload),
  }),
  text: Object.freeze({
    sentenceCase: (s) => textFormatters().sentenceCase(s),
  }),
  resourceScheduler,
  slotAvailability,
  resourceBookingOffer,
  outsideSessionApp,
  stayCodeResolver,
  stayCodeLink,
  // SDK 2.94.0 — a stored e-mail template rendered for a property as a message a platform sends itself (specs/platforms/airbnb-scheduled-messages.md rules 6-8).
  emails: Object.freeze({
    renderForListing: (args) => require('../../domains/emails/utils/platformListingMail').renderForListing(args),
  }),
  accountingJournal,
  resourceHolds,
  dayEvents,
  optionPurchases,
  homeData,
  homeSelection,
  studioSubjects,
  // SDK 2.26.0 (specs/guest-app/guest-app.md rules 33, 35, 36) — the card payment of a plugin's basket (a guest order): a
  // `complement` link at the basket's exact total, read on demand, withdrawn; its paid effect is `ctx.paymentBasket`'s.
  payments: Object.freeze({
    basketLink: (reservationId, basket, options) => basketPayments().basketLink(reservationId, basket, options),
    // SDK 2.33.0 — the same with no stay: `({ source, ref, title, amountCents, validityMinutes?, items? }, { redirectUrl })` (`items` — SDK 2.46.0 — `[{ title, quantity, totalCents, vatRatePercent, description? }]` summing to `amountCents`: one link item per line) (`validityMinutes`, 1 to 2880, the link's own life, 30 when absent); the link is billed to `<source>:<ref>`
    // and its paid effect is `ctx.paymentBasket`'s, called with `reservationId: null`.
    saleLink: (sale, options) => basketPayments().saleLink(sale, options),
    refreshBasketLink: (linkId, options) => basketPayments().refreshBasketLink(linkId, options),
    withdrawBasketLink: (linkId) => basketPayments().withdrawBasketLink(linkId),
    // SDK 2.61.0 (specs/accounting/online-sale-invoices.md rules 12-17) — where a payment link's money landed in the bank, and the invoice of its sale joined to it. `creditsOf(linkId)` →
    // `[{ part: 'immediate' | 'release' | 'whole', transactionId, settledOn }]` (`[]` while no provider answers); `attachmentView({ invoiceId, paymentLinkId, paidOn })` → what the invoice block says;
    // `attachToCredits({ invoiceId, paymentLinkId })` joins the PDF to the credits known now; `attachInvoice({ invoiceId, transactionId, part })` joins it to one transaction (« Choisir la transaction »).
    creditsOf: (linkId) => basketPayments().creditsOf(linkId),
    // `invoiceOf(linkId)` → `{ invoiceId, pluginId } | null`: the invoice of the sale the link paid, asked of the plugins that declared `ctx.saleInvoices`.
    invoiceOf: (linkId) => basketPayments().invoiceOf(linkId),
    attachmentView: (args) => basketPayments().attachmentView(args),
    attachToCredits: (args) => basketPayments().attachToCredits(args),
    attachInvoice: (args) => basketPayments().attachInvoice(args),
    // specs/accounting/stay-invoices.md rules 2-3, 6 — the payments a stay has received, one entry each, with the money split as it was frozen: `[{ ledgerKey, ledgerKeys, amountCents, paidDate, method, paymentLinkId, split, kind, number }]`; `options.keepApart` lists the ledger keys that already have an invoice, never merged into a payment.
    paidPaymentsOf: (reservationId, db, options) => require('../../domains/payments/utils/stayPaymentsRead').paidPaymentsOf(reservationId, db || database(), options),
    // `attachToLedger({ invoiceId, reservationId, ledgerKeys })` joins a stay invoice to the credits reconciled to those rows of the stay; `ledgerAttachmentView({ invoiceId, reservationId, ledgerKeys })` says where it stands.
    attachToLedger: (args) => basketPayments().attachToLedger(args),
    ledgerAttachmentView: (args) => basketPayments().ledgerAttachmentView(args),
    // specs/accounting/stay-invoices.md rule 18 — `ledgerInvoiceNumbers(reservationId)` → `{ [ledgerKey]: invoiceNumber }`: the live invoices of the stay's rows (`{}` while `stay-invoices` is off).
    ledgerInvoiceNumbers: (reservationId) => require('../../domains/payments/utils/pluginLedgerTranches').ledgerInvoiceNumbers(reservationId),
    // The Paris day each of those invoices was issued on (`{ [ledgerKey]: 'YYYY-MM-DD' }`), what the invoice prints.
    ledgerInvoiceDays: (reservationId) => require('../../domains/payments/utils/pluginLedgerTranches').ledgerInvoiceDays(reservationId),
  }),
});
require('../../domains/settings/ports/pluginHost').wire({ dayEvents, optionPurchases });
require('../../domains/calendar/ports/absenceImpact').wire({ impactOf: absenceImpact, wording: absenceWording });
