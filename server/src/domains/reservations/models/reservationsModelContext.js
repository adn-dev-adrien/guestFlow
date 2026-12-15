/**
 * Context of the reservations model: the catalogue provider, the booking-lines model and the schema
 * probes (`HAS_*`) every other part reads. Built first by createReservationsModel.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { registerDirectChannelSql } = require('../../catalogue/utils/platformNameFormat');
const { create: createCatalogueProvider } = require('../ports/catalogueProvider');
const bookingLinesModel = require('./bookingLinesModel');

function build(ctx) {
  const { database } = ctx;
  const catalogue = createCatalogueProvider(database);
  // The own channels, read at query time (specs/plugins/plugins-phase-p-productisation.md rule 19).
  registerDirectChannelSql(database);
  // Per-reservation breakfast time (specs/options/breakfast-time.md). Persisted via a dedicated guarded
  // write so the core INSERT/UPDATE SQL stays untouched; absent in minimal test schemas → no-op.
  const HAS_RESERVATION_BREAKFAST_TIME = (() => {
    try { return database.prepare("PRAGMA table_info(reservations)").all().some((c) => c.name === 'breakfastTime'); }
    catch { return false; }
  })();
  // specs/platforms/platform-extra-guest-complement.md §5 — the paid base and the arrival part of the supplement,
  // as the engine resolved them. A collected complement keeps what was collected (rule 12).
  const HAS_EXTRA_GUEST_COMPLEMENT = (() => {
    try { return database.prepare("PRAGMA table_info(reservations)").all().some((c) => c.name === 'extraGuestComplementSurcharge'); }
    catch { return false; }
  })();
  // specs/tourist-tax/platform-added-guests-tourist-tax.md §5 — the engine already kept a collected amount (rule 7).
  const HAS_ADDED_GUESTS_TAX = (() => {
    try { return database.prepare("PRAGMA table_info(reservations)").all().some((c) => c.name === 'platformPaidOccupants'); }
    catch { return false; }
  })();
  // specs/pricing/pricing-components.md §3 rule 8 — what EXTRA GUESTS and TOURIST TAX gave the save, for a later sale to read as stored.
  // A quote with no records (a halted quote: no night) clears them, so a sale runs the units.
  const HAS_SALE_FIGURES = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'storedTouristTax'); } catch { return false; }
  })();
  // Rules 16, 58: the target of the stay discount, written beside the percent. Absent from the payload → what is stored stays.
  const HAS_DISCOUNT_TARGET = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'discountTarget'); } catch { return false; }
  })();
  // specs/devis/devis-discount-line.md rules 1, 7, 12: the stay discount line — its three typed columns (absent from the payload → what is stored
  // stays) and, when the save writes the stay's money (`quote` given), the amount and the shares per family the quote took off.
  const HAS_STAY_DISCOUNT = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'stayDiscountShares'); } catch { return false; }
  })();
  // Per-reservation email language (specs/emails/email-language-fr-en.md). Guarded; 'en' or 'fr' (default), only
  // written when the payload carries it. Absent column (minimal test schema) → no-op.
  const HAS_EMAIL_LANGUAGE = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'emailLanguage'); }
    catch { return false; }
  })();
  // « En fin de séjour » marker (specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 5). Guarded
  // so minimal test schemas without the column simply skip the write.
  const HAS_COMPLEMENT_DEFERRED = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementDeferredToCheckout'); }
    catch { return false; }
  })();
  // Human-readable reservation number (specs/reservations/reservation-number-and-search.md §3). Guarded so minimal
  // test schemas without the column simply skip it.
  const HAS_RESERVATION_NUMBER = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'reservationNumber'); }
    catch { return false; }
  })();
  // Every write to reservation_options / _custom_options / _resources / _nights goes through this
  // shared store, which `devisModel` uses too (specs/devis/devis-extras-parity-and-price-lock.md §4.1).
  const bookingLines = bookingLinesModel.buildModel(database);
  // « This option row was added by the arrival SAS » (specs/sas/sas-upsells-activate-catalogue-option.md
  // §3.2 rule 5). Guarded so minimal test schemas without the column simply behave as legacy.
  const HAS_RESERVATION_PLATFORM = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'platform'); }
    catch { return false; }
  })();
  const HAS_RO_SAS_ARRIVAL_ORIGIN = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'sasArrivalOrigin'); }
    catch { return false; }
  })();
  const HAS_RO_SAS_SESSION_UNITS = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'sasSessionUnits'); }
    catch { return false; }
  })();
  // Check-in / check-out hours of the stay — they bound the moments a card option can be served on
  // (specs/sas/sas-breakfast-and-catering-upsell.md §3.2). Guarded: a minimal schema falls back to the
  // usual 15:00 / 10:00.
  const HAS_RESERVATION_CHECK_TIMES = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'checkInTime'); }
    catch { return false; }
  })();
  // Per-reservation moments of a card option (specs/options/option-planning-card.md §3.2). The arrival SAS
  // writes them when it sells the breakfast / a meal; guarded like every other optional column.
  const HAS_RO_CARD_OCCURRENCES = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'cardOccurrences'); }
    catch { return false; }
  })();
  // Served persons of a per-person card option (specs/options/card-option-served-persons.md §5), and the
  // property capacity that bounds it. Guarded like every other optional column.
  const HAS_RO_CARD_NIGHTS = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'cardNights'); }
    catch { return false; }
  })();
  const HAS_RO_CARD_PERSONS = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'cardPersons'); }
    catch { return false; }
  })();
  const HAS_PROPERTY_MAX_GUESTS = (() => {
    try { return database.prepare('PRAGMA table_info(properties)').all().some((c) => c.name === 'maxGuests'); }
    catch { return false; }
  })();
  // specs/plugins/plugins-phase-3c-hourly-resources.md rules 6–7 — which plugin line of the SAS a custom row is.
  const HAS_RCO_LINE_ID = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'lineId'); } catch { return false; }
  })();
  const HAS_RCO_SAS_LINE_KEY = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'sasLineKey'); } catch { return false; }
  })();
  const HAS_RCO_QUANTITY = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'quantity'); } catch { return false; }
  })();
  // Extras baseline captured when the stay starts (specs/sas/mid-stay-extras-to-end-of-stay-complement.md
  // §3.1). Guarded so minimal test schemas without the column simply never route anything to the
  // end-of-stay complement (legacy behaviour).
  const HAS_ARRIVAL_EXTRAS_BASELINE = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'arrivalExtrasBaseline'); }
    catch { return false; }
  })();
  // « Notes en séjour » register (specs/sas/mid-stay-notes.md §3.1). Same guard rationale.
  const HAS_MID_STAY_NOTES = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'midStaySettledNotes'); }
    catch { return false; }
  })();
  // specs/sas/adjustable-complement-amounts.md §3.3 — the operator's amount for the end-of-stay
  // complement. Guarded like every other late column so minimal test schemas simply see « no
  // adjustment » and behave exactly as before.
  const HAS_COMPLEMENT_OVERRIDES = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
      return cols.includes('complementAmountOverride') && cols.includes('endOfStayComplementAmountOverride');
    } catch { return false; }
  })();
  const HAS_COMPLEMENT_ALLOCATION = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementAllocation'); }
    catch { return false; }
  })();
  // Resources live in their own pair of tables, absent from the minimal SAS test schemas — guarded so
  // an offer run there simply has no resource line to look at.
  const HAS_RESOURCE_TABLES = (() => {
    try {
      return database.prepare('PRAGMA table_info(reservation_resources)').all().length > 0
        && database.prepare('PRAGMA table_info(resources)').all().length > 0;
    } catch { return false; }
  })();
  // Client-visibility flag on the options catalog (specs/linen/laundry-bath-mat.md §3 rule 11). Guarded
  // so minimal test schemas without the column degrade to "visible" (the SELECT emits 1).
  const HAS_OPTION_DISPLAY_TO_CLIENT = (() => {
    try { return database.prepare('PRAGMA table_info(options)').all().some((c) => c.name === 'displayToClient'); }
    catch { return false; }
  })();
  const OPTION_DISPLAY_TO_CLIENT_SELECT = HAS_OPTION_DISPLAY_TO_CLIENT
    ? 'o.displayToClient as displayToClient' : '1 as displayToClient';
  // What the stay's lines bill: a run's sales and gifts move `finalPrice` by exactly the difference between two readings, so the
  // stored total keeps describing the stored lines (the fiche's stored summary derives the accommodation from it). Null on a
  // minimal schema without the column, which then has nothing to move (arrival-departure-sas.md rule 32).
  const hasTable = (t) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
  const HAS_EXTRA_GUEST_OFFERED = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'extraGuestSurchargeOffered');
  // Rule 90.3 — the evening of an hourly resource is a component of its session line (the resource's first line), not a line computed
  // elsewhere. A plugin's item names the component it is (`component: { kind: 'evening', resourceId }`, its amount the evening of every
  // placed session, 0 € included, so a component shrinks back). The component sits on the session line while that line is the open arrival complement's (routed there, not offered,
  // not settled apart); otherwise what the sessions add beyond the evening the line already carries rides a line of its own, collected at
  // the arrival — today the SAS's `evening:<id>` line, through the collected-complement routing when the complement is collected (a
  // resource line with no hours is not priced by the engine). Guard: a stay holding a stored `evening:<id>` line keeps it for that
  // resource, and its session line gets no component — the evening is billed once.
  const HAS_RR_COMPONENTS = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_resources)').all().some((c) => c.name === 'components'); } catch { return false; }
  })();
  return { HAS_ADDED_GUESTS_TAX, HAS_ARRIVAL_EXTRAS_BASELINE, HAS_COMPLEMENT_ALLOCATION, HAS_COMPLEMENT_DEFERRED, HAS_COMPLEMENT_OVERRIDES, HAS_DISCOUNT_TARGET, HAS_EMAIL_LANGUAGE, HAS_EXTRA_GUEST_COMPLEMENT, HAS_EXTRA_GUEST_OFFERED, HAS_MID_STAY_NOTES, HAS_PROPERTY_MAX_GUESTS, HAS_RCO_LINE_ID, HAS_RCO_QUANTITY, HAS_RCO_SAS_LINE_KEY, HAS_RESERVATION_BREAKFAST_TIME, HAS_RESERVATION_CHECK_TIMES, HAS_RESERVATION_NUMBER, HAS_RESERVATION_PLATFORM, HAS_RESOURCE_TABLES, HAS_RO_CARD_NIGHTS, HAS_RO_CARD_OCCURRENCES, HAS_RO_CARD_PERSONS, HAS_RO_SAS_ARRIVAL_ORIGIN, HAS_RO_SAS_SESSION_UNITS, HAS_RR_COMPONENTS, HAS_SALE_FIGURES, HAS_STAY_DISCOUNT, OPTION_DISPLAY_TO_CLIENT_SELECT, bookingLines, catalogue, hasTable };
}

module.exports = { build };
