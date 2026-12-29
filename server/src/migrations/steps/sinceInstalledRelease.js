/**
 * The boot migrations of the changes made after v4.32.0, the last release the only instance (production) has installed
 * (specs/tech/migrations-baseline.md, specs/tech/prune-run-migrations.md). `schema.sql` already holds their end state, so a fresh
 * database runs them as no-ops. Pruned (entry here, file, tests) once production has run them; the next prune changes this file's
 * content, not its name.
 *
 * - specs/tech/prune-run-migrations.md rule 15: the legacy `app_settings` columns the plugins moved are dropped, once, with a schema floor.
 * - specs/settings/settings-fewer-fields.md rules 18, 24: the plugin settings nobody reads are deleted, the outside-VAT setting goes unless a rate would change, the unread columns are dropped.
 * - specs/resources/resource-advised-ignition.md rule 1: `resources.ignitionLeadMinutes` is added.
 * - specs/guest-app/guest-app-early-late-booking.md rules 7-8, 16, 18: `properties.earliestCheckIn` / `latestCheckOut`, `reservations.lateDepartureDueTime`, the confirmation mail's stay-hours line.
 * - specs/devis/devis-send-by-email.md rule 6a: the quote template's default choices block puts each link under its option; the template is named « Devis ».
 * - specs/options/baby-bed-supplement.md rule 20 (genericity-7): `platforms.babyBedFree` is added and ticked for the platforms that were free before.
 * - specs/payments/cheque-planned-bank-date.md §5: `payment_tenders.plannedBankDate` is added.
 * - specs/reservations/reservation-fiche-declutter.md §5: `payment_tenders.chequeNumber` is added.
 * - specs/site/payment-failure-fallback.md rule 10: the gift voucher payment-link mail says its validity through `{{linkValidity}}`.
 * - specs/payments/cancellation-insurance.md rule 36: `reservation_options.insurancePremiumCents` / `insuranceMarginVatRate` are added, NULL on every existing line (nothing is re-split).
 * - specs/sas/offer-whole-complement.md §5: `reservations.complementOfferedGaps` is added.
 * - specs/platforms/grouped-platform-listings.md §4.1: `ical_sources.listingId` is added and the unique index of the sources takes it.
 * - specs/platforms/grouped-listing-price-grid.md §5: `ical_listings.reportedPrices` is added, NULL on every listing.
 * - specs/options/option-pin-per-property.md rule 6: `property_options.alwaysVisible` is added and copied from the options pinned until now.
 * - specs/emails/site-quote-email.md rule 14h: the recap's « Montant total du séjour » of the quote and payment mails includes the tourist tax.
 */

function run(db) {
  // specs/resources/resource-advised-ignition.md rule 1 — the advised ignition lead; NULL = same as heatUpMinutes.
  if (!db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'ignitionLeadMinutes')) db.exec('ALTER TABLE resources ADD COLUMN ignitionLeadMinutes INTEGER');
  const optionColumns = db.prepare('PRAGMA table_info(reservation_options)').all();
  if (optionColumns.length && !optionColumns.some((c) => c.name === 'insurancePremiumCents')) db.exec('ALTER TABLE reservation_options ADD COLUMN insurancePremiumCents INTEGER');
  if (optionColumns.length && !optionColumns.some((c) => c.name === 'insuranceMarginVatRate')) db.exec('ALTER TABLE reservation_options ADD COLUMN insuranceMarginVatRate REAL');
  // specs/sas/offer-whole-complement.md §5 — the offered gap keys of the arrival complement; NULL = none.
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementOfferedGaps')) db.exec('ALTER TABLE reservations ADD COLUMN complementOfferedGaps TEXT');
  require('../icalListingsMigration').run(db);
  require('../icalListingReportedPricesMigration').run(db);
  require('../guestEarlyLateBookingMigration').run(db);
  require('../babyBedFreePlatformMigration').run(db);
  require('../chequePlannedBankDateMigration').run(db);
  require('../dropLegacySettingsColumns').dropLegacySettingsColumns(db);
  require('../settingsFewerFieldsMigration').run(db);
  if (require('../quoteChoicesLinkPlacementMigration').runQuoteChoicesLinkPlacementMigration(db).updated) console.log('[migration:quote-choices-link-placement] site_quote updated');
  if (require('../voucherLinkValidityMigration').run(db).updated) console.log('[migration:voucher-link-validity] voucher_payment_link updated');
  require('../optionPinPerPropertyMigration').run(db);
  require('../purchaseReminderMigration').run(db);
  const quoteTotal = require('../quoteTotalWithTouristTaxMigration').run(db).updated;
  if (quoteTotal) console.log(`[migration:quote-total-with-tourist-tax] ${quoteTotal} template(s) updated`);
}

module.exports = { run };
