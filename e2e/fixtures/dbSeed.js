// @ts-check
// Direct SQLite seed helpers (specs/tech/e2e-playwright-smoke-suite.md §3.1 rule 6, §4.3). Used when
// the spec wants to exercise the UI surfacing of server-side state WITHOUT going through the
// real engine (sync, simulation, etc.). The engines have dense unit test coverage already
// (~880 server tests pin their math); the E2E suite verifies that the Dashboard / Planning
// surface those states correctly.
//
// The helpers open the same `DB_PATH` SQLite file the server is using. SQLite shares the file
// across processes, so direct INSERTs are immediately visible on the next API read. WAL is
// auto-flushed.

const Database = require('better-sqlite3');

const DB_PATH = process.env.GUESTFLOW_E2E_DB_PATH || '/tmp/guestflow-e2e.db';

function withDb(fn) {
  const db = new Database(DB_PATH);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/**
 * Insert a pending row in `ical_date_drift_alerts` (specs/platforms/ical-sync-override-locked-dates.md
 * §5). Used by the Dashboard date-drift card spec — no need to run the real sync engine.
 */
function seedPendingDateDrift({ reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate }) {
  return withDb((db) => {
    const res = db.prepare(`
      INSERT INTO ical_date_drift_alerts
        (reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate, detectedAt)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `).run(reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate);
    return Number(res.lastInsertRowid);
  });
}

/**
 * Insert a pending row in `ical_cancellation_alerts` (specs/platforms/ical-cancellation-approval.md §5).
 */
function seedPendingCancellation({ reservationId, sourceId, eventUid }) {
  return withDb((db) => {
    const res = db.prepare(`
      INSERT INTO ical_cancellation_alerts (reservationId, sourceId, eventUid, detectedAt)
      VALUES (?, ?, ?, datetime('now'))
    `).run(reservationId, sourceId, eventUid);
    return Number(res.lastInsertRowid);
  });
}

/**
 * Stamp the linen stock in the `linen` plugin's settings so the linen simulation projects a shortage
 * given the reservations already in the DB (specs/linen/linen-inventory-shortage-tracking.md §5,
 * specs/plugins/plugins-phase-2-hosts.md rule 15). The caller is responsible for having seeded enough
 * reservations to actually exceed the stock.
 */
function setLinenStock({ single = 0, double = 0, baby = 0, large = 0, medium = 0, small = 0 } = {}) {
  return withDb((db) => {
    const upsert = db.prepare(`
      INSERT INTO plugin_settings (plugin_id, key, value, updated_at) VALUES ('linen', ?, ?, datetime('now'))
      ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    Object.entries({
      bedLinenStockSingle: single, bedLinenStockDouble: double, bedLinenStockBaby: baby,
      towelStockLarge: large, towelStockMedium: medium, towelStockSmall: small,
    }).forEach(([key, value]) => upsert.run(key, String(value)));
  });
}

/**
 * A bed-linen option ticked on the given stays `{ id, singleBeds }`, with their single beds written, so
 * their sheets reach the laundry cards (specs/linen/linen-laundry-days.md §7.3). Returns the option id, to hand
 * back to `removeBedLinenOption`.
 */
function seedBedLinenOption(stays) {
  return withDb((db) => {
    const res = db.prepare("INSERT INTO options (title, price, priceType, countsAsBedLinen) VALUES ('Linge de lit (E2E blanchisserie)', 0, 'per_stay', 1)").run();
    const optionId = Number(res.lastInsertRowid);
    const link = db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity) VALUES (?, ?, 1)');
    stays.forEach(({ id, singleBeds }) => {
      link.run(id, optionId);
      db.prepare('UPDATE reservations SET singleBeds = ? WHERE id = ?').run(singleBeds, id);
    });
    return optionId;
  });
}

function removeBedLinenOption(optionId) {
  return withDb((db) => {
    db.prepare('DELETE FROM reservation_options WHERE optionId = ?').run(optionId);
    db.prepare('DELETE FROM options WHERE id = ?').run(optionId);
  });
}

/**
 * Insert an establishment closure (specs/pricing/establishment-closures.md). Used to verify the
 * reservation form rejects dates inside a closure.
 */
function seedClosure({ propertyId, startDate, endDate, reason = 'Test closure' }) {
  return withDb((db) => {
    const res = db.prepare(`
      INSERT INTO establishment_closures (propertyId, startDate, endDate, reason)
      VALUES (?, ?, ?, ?)
    `).run(propertyId, startDate, endDate, reason);
    return Number(res.lastInsertRowid);
  });
}

/**
 * Toggle the global "allow editing past reservations" flag for the admin escape hatch test
 * (specs/reservations/admin-unlock-past-reservations.md).
 */
function setAllowEditPastReservations(value) {
  return withDb((db) => {
    db.prepare('UPDATE app_settings SET allowEditPastReservations = ? WHERE id = 1')
      .run(value ? 1 : 0);
  });
}

/**
 * Mark a reservation as iCal-sync-locked so the date-drift / cancellation specs can exercise
 * the locked branch without going through a manual edit cycle.
 */
function lockIcalReservation(reservationId) {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET icalSyncLocked = 1 WHERE id = ?').run(reservationId);
  });
}

/**
 * Force a reservation's stay dates directly (bypasses the API "no past dates" guard). Used to set up
 * a past stay for the email-history rolling-window spec without flipping the global admin escape hatch.
 */
// specs/payments/reservation-payment-ledger.md — a property that takes an acompte (30 %), so the ledger has
// both an acompte and a solde row.
// The general « Acompte » switch (specs/payments/quote-full-or-installments.md rules 1-2) starts OFF on a fresh database and hides
// every acompte block and row: a property that takes an acompte turns it on too.
function enableGeneralDeposit() {
  return withDb((db) => {
    db.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
  });
}

function enablePropertyDeposit(propertyId, percent = 30) {
  enableGeneralDeposit();
  return withDb((db) => {
    db.prepare('UPDATE properties SET depositEnabled = 1, depositPercent = ? WHERE id = ?').run(percent, propertyId);
  });
}

// specs/payments/reservation-payment-ledger.md rule 7 — a stored amount that drifted from today's engine (a
// stay priced under an earlier rule), to prove the fiche shows and marks what is stored.
function setReservationAmounts(reservationId, fields) {
  return withDb((db) => {
    const cols = Object.keys(fields);
    db.prepare(`UPDATE reservations SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(...cols.map((c) => fields[c]), reservationId);
  });
}

// specs/payments/reservation-payment-ledger.md §3.8 — a property with one season (so the « Prix plateformes » grid
// has a cell) and a commissioned platform: the grid then lists the night at ceil(price / (1 − c)).
function seedPlatformChannel({ propertyId, platform, commissionPercent, pricePerNight }) {
  return withDb((db) => {
    db.prepare('INSERT INTO platforms (name, commissionPercent) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET commissionPercent = excluded.commissionPercent')
      .run(platform, commissionPercent);
    db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, minNights) VALUES (?, 'Standard', ?, 1)")
      .run(propertyId, pricePerNight);
  });
}

function setReservationDates(reservationId, startDate, endDate) {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?')
      .run(startDate, endDate, reservationId);
  });
}

/**
 * Insert a row in `email_log` (specs/emails/email-history-rolling-window.md). Used to exercise the
 * history list + rolling window without an SMTP send.
 */
function seedEmailLog({ reservationId, templateId = null, status = 'sent', channel = 'smtp', renderedSubject = 'Sujet test', renderedBody = 'Corps test', recipientEmail = 'guest@test.fr', sentAt = null }) {
  return withDb((db) => {
    const res = db.prepare(`
      INSERT INTO email_log
        (templateId, reservationId, sentAt, status, channel, errorMessage, renderedSubject, renderedBody, recipientEmail)
      VALUES (?, ?, COALESCE(?, datetime('now')), ?, ?, '', ?, ?, ?)
    `).run(templateId, reservationId, sentAt, status, channel, renderedSubject, renderedBody, recipientEmail);
    return Number(res.lastInsertRowid);
  });
}

/**
 * Set a reservation's email language directly (transitional fallback path).
 */
function setEmailLanguage(reservationId, lang) {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET emailLanguage = ? WHERE id = ?')
      .run(String(lang) === 'en' ? 'en' : 'fr', reservationId);
  });
}

/**
 * Set a CLIENT's email language (specs/emails/email-client-language-and-fiche-polish.md) — drives every email
 * for that client. The API create helper doesn't take it, so the spec stamps it here.
 */
function setClientEmailLanguage(clientId, lang) {
  return withDb((db) => {
    db.prepare('UPDATE clients SET emailLanguage = ? WHERE id = ?')
      .run(String(lang) === 'en' ? 'en' : 'fr', clientId);
  });
}

/**
 * A « Boissons » + « Restauration » catalogue, linked to one property. The core no longer seeds one
 * (specs/plugins/plugins-phase-p-productisation.md rule 12): the spec that needs it brings it, here the list
 * Solio's database holds. Idempotent per article.
 */
function seedCateringOptions(propertyId) {
  const CATERING = require('../../server/src/tests/fixtures/productisation/solio-catering.json');
  return withDb((db) => {
    for (const o of CATERING) {
      let row = db.prepare('SELECT id FROM options WHERE seedKey = ?').get(o.seedKey);
      if (!row) {
        const res = db.prepare("INSERT INTO options (title, price, priceType, category, seedKey) VALUES (?, ?, 'per_stay', ?, ?)")
          .run(o.title, o.price, o.category, o.seedKey);
        row = { id: Number(res.lastInsertRowid) };
      }
      db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, row.id);
    }
  });
}

/**
 * Set one company setting (specs/emails/guest-email-texts-made-simple.md rule 15 — the test send goes to the
 * company address). Returns the previous value so a spec can put it back.
 */
function setCompanySetting(column, value) {
  if (!['companyEmail', 'companyPhone'].includes(column)) throw new Error(`unsupported column ${column}`);
  return withDb((db) => {
    const previous = (db.prepare(`SELECT ${column} AS v FROM app_settings LIMIT 1`).get() || {}).v;
    db.prepare(`UPDATE app_settings SET ${column} = ?`).run(value);
    return previous;
  });
}

/**
 * The public URL the userscript of a plugin embeds (app_settings.publicUrl) — empty on a fresh database.
 */
function setPublicUrl(url) {
  return withDb((db) => {
    db.prepare('UPDATE app_settings SET publicUrl = ? WHERE id = 1').run(url);
  });
}

/**
 * Make a reservation look like the placeholder an iCal import created: source type and feed key.
 */
function markIcalImported(reservationId, platformKey) {
  return withDb((db) => {
    // Like a real import: the stay points at an active source of its property for that platform, which
    // is what the Booking intake reads to tell Booking's stays (specs/platforms/booking-extranet-intake.md rule 21).
    const { propertyId } = db.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(reservationId);
    const existing = db.prepare('SELECT id FROM ical_sources WHERE propertyId = ? AND platformKey = ?').get(propertyId, platformKey);
    const sourceId = existing ? existing.id : Number(db.prepare(
      "INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, isActive) VALUES (?, ?, '', ?, ?, 1)",
    ).run(propertyId, platformKey, platformKey, platformKey).lastInsertRowid);
    db.prepare("UPDATE reservations SET sourceType = 'ical', sourcePlatformKey = ?, sourceIcalSourceId = ? WHERE id = ?")
      .run(platformKey, sourceId, reservationId);
  });
}

/**
 * Overwrite one stored « Paiement plateforme » figure, as if the operator had edited it by hand.
 */
function setPlatformPayout(reservationId, amount) {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET platformPayoutAmount = ? WHERE id = ?').run(amount, reservationId);
  });
}

// specs/accounting/vat-optional-mode.md — a stay booked in the past, so a switch « à partir d'aujourd'hui » leaves it alone.
function backdateReservation(reservationId, createdAt) {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET createdAt = ? WHERE id = ?').run(createdAt, reservationId);
  });
}

// The shared E2E database carries the VAT regime from one spec to the next: back to period 1 at 10 %.
function resetVatRegime() {
  return withDb((db) => {
    db.prepare('UPDATE reservations SET vatPeriodId = 1').run();
    db.prepare('DELETE FROM vat_periods WHERE id > 1').run();
    db.prepare('UPDATE vat_periods SET rate = 10 WHERE id = 1').run();
    db.prepare('UPDATE app_settings SET vatRate = 10 WHERE id = 1').run();
    db.prepare('UPDATE app_settings SET vatFranchiseThreshold = NULL, vatFranchiseThresholdSetAt = NULL WHERE id = 1').run();
  });
}

/** The regime in force becomes « Sans TVA · art. 293 B » for every reservation (the switch itself has its own spec). */
function setFranchiseRegime() {
  return withDb((db) => {
    db.prepare("INSERT INTO vat_periods (regime, rate, legalMention, basis) VALUES ('not_subject', 0, 'art_293_b', 'all')").run();
    db.prepare('UPDATE app_settings SET vatRate = 0 WHERE id = 1').run();
  });
}

/**
 * Make the bank reconciliation readable on the E2E database (specs/accounting/reconciliation-assisted-matching.md):
 * a stored Qonto connection marker (no Qonto call is ever made), the start date, and credits loaded
 * straight into the plugin's table. Fictional data only.
 */
function seedBankCredits({ startDate = '2026-01-01', credits = [] } = {}) {
  return withDb((db) => {
    const put = db.prepare(`INSERT INTO plugin_settings (plugin_id, key, value, updated_at) VALUES ('online-payment', ?, ?, datetime('now'))
      ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
    put.run('qontoRefreshTokenEncrypted', 'e2e-not-a-real-token');
    put.run('reconciliationStartDate', startDate);
    put.run('reconciliationBankAccountId', 'e2e-account');
    put.run('reconciliationLastReadAt', new Date().toISOString());
    const insert = db.prepare(`INSERT OR REPLACE INTO bank_transactions
      (id, bankAccountId, amountCents, currency, settledAt, emittedAt, updatedAt, operationType, label, counterpartyName, reference, note, source, fetchedAt)
      VALUES (@id, 'e2e-account', @amountCents, 'EUR', @settledAt, @settledAt, @settledAt, 'income', @counterpartyName, @counterpartyName, @reference, '', 'qonto', datetime('now'))`);
    credits.forEach((c) => insert.run({ reference: '', ...c, settledAt: `${c.date}T09:00:00.000Z` }));
  });
}

/**
 * What Mollie says about one settlement (specs/accounting/reconciliation-link-any-fiche.md rule 10): the payments it paid, read once.
 * Fictional data only; removed by `clearBankSeed`.
 */
function seedMollieSettlement({ id, reference, amountCents, reserveHeldCents = 0, payments = [] }) {
  return withDb((db) => {
    db.prepare(`INSERT OR REPLACE INTO mollie_settlements (id, reference, settledAt, amountCents, costsCents, reserveHeldCents, reserveReleasedCents, source, fetchedAt)
      VALUES (?, ?, NULL, ?, 0, ?, 0, 'balance', datetime('now'))`).run(id, reference, amountCents, reserveHeldCents);
    const put = db.prepare(`INSERT OR REPLACE INTO mollie_settlement_payments
      (settlementId, molliePaymentId, kind, amountCents, grossCents, reserveCents, feeCents, paidAt, description, splitId)
      VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, NULL)`);
    payments.forEach((p) => put.run(id, p.id, p.kind || 'immediate', p.amountCents, p.grossCents, p.reserveCents, p.description || ''));
  });
}

/** Undo `seedBankCredits`: the instance reads as not connected again, so the other specs are untouched. */
function clearBankSeed() {
  return withDb((db) => {
    db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'online-payment' AND key IN ('qontoRefreshTokenEncrypted', 'reconciliationStartDate', 'reconciliationBankAccountId', 'reconciliationLastReadAt')").run();
    db.prepare("DELETE FROM bank_reconciliation_lines WHERE transactionId LIKE 'e2e-%' OR transactionId LIKE 'tc-%'").run();
    db.prepare("DELETE FROM bank_transactions WHERE bankAccountId = 'e2e-account'").run();
    db.prepare("DELETE FROM mollie_settlement_payments WHERE settlementId LIKE 'e2e-%'").run();
    db.prepare("DELETE FROM mollie_settlements WHERE id LIKE 'e2e-%'").run();
    db.prepare("DELETE FROM mollie_payment_splits WHERE sourceType = 'manual' AND sourceKey LIKE 'e2e-%'").run();
  });
}

/**
 * What a plugin intake or the iCal sync does to a stay behind the operator's back: a new note and a
 * newer `updatedAt` (specs/reservations/reservation-fiche-concurrency.md). The version moves five minutes ahead so
 * the test never depends on the clock's one-second resolution.
 */
function simulateBackgroundWrite(reservationId, notes) {
  return withDb((db) => db.prepare("UPDATE reservations SET notes = ?, updatedAt = datetime('now', '+5 minutes') WHERE id = ?").run(notes, reservationId));
}

/**
 * A plain per-person option on a priced property (specs/options/non-card-option-served-persons.md rule 25).
 */
function seedPerPersonOption({ propertyId, title, price, priceType = 'per_person' }) {
  return withDb((db) => {
    const optionId = Number(db.prepare('INSERT INTO options (title, price, priceType) VALUES (?, ?, ?)').run(title, price, priceType).lastInsertRowid);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, optionId);
    // A fiche with an unpriced night cannot be saved: give the property a season.
    db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, minNights) VALUES (?, 'Standard', 100, 1)").run(propertyId);
    return optionId;
  });
}

/**
 * A hold of a gift voucher on a quote, as the public booking takes it (specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 2): the ledger is
 * append-only and the balance is its sum, so one `hold` movement is the whole state.
 */
function seedVoucherHold({ voucherId, devisId, amountCents }) {
  return withDb((db) => {
    const res = db.prepare(`INSERT INTO gift_voucher_movements (voucherId, kind, amountCents, devisId, actor, idempotencyKey, createdAt)
      VALUES (?, 'hold', ?, ?, 'public', ?, datetime('now'))`).run(voucherId, -amountCents, devisId, `hold:devis:${devisId}:e2e`);
    return Number(res.lastInsertRowid);
  });
}

/** A held use of a promo code on a quote (`lodging:<devisId>`, as the public booking takes it), with the subject the uses dialog reads. */
function seedPromoUse({ codeId, devisId, discountCents, label, clientName }) {
  return withDb((db) => {
    const subject = JSON.stringify({ label, path: `/reservations/${devisId}`, clientName });
    const res = db.prepare("INSERT INTO promo_code_uses (codeId, kind, ref, discountCents, state, subject, at) VALUES (?, 'lodging', ?, ?, 'held', ?, ?)")
      .run(codeId, `lodging:${devisId}`, discountCents, subject, new Date().toISOString());
    return Number(res.lastInsertRowid);
  });
}

/** An open payment link of a stay, with no call to a provider: what the fiche reads to know the balance (or the whole) was already asked for. */
function seedOpenPaymentLink({ reservationId, type, amountCents }) {
  return withDb((db) => {
    const res = db.prepare("INSERT INTO payment_links (reservationId, type, providerLinkId, url, amountCents, status) VALUES (?, ?, ?, 'https://pay.example.test/e2e', ?, 'open')")
      .run(reservationId, type, `e2e-link-${reservationId}-${type}`, amountCents);
    return Number(res.lastInsertRowid);
  });
}

/** Cancels the link `seedOpenPaymentLink` loaded: an open link keeps online-payment from being switched off (OPEN_PAYMENT_LINKS), a spec of the plugin-toggles project would then fail. */
function cancelSeededPaymentLink(linkId) {
  return withDb((db) => db.prepare("UPDATE payment_links SET status = 'cancelled' WHERE id = ?").run(linkId));
}

/**
 * A garage socket as the house describes it (specs/guest-app/guest-app-ev-charging.md): its catalogue row, its three readings and the connector's
 * last poll, written the way the Sowel connector stores them. Called again, it moves the readings (a raised `energy` index) and keeps the house « fresh ».
 */
function seedEvSocket({ equipmentId = 'ev-e2e', energy = 100, vehicle = 'charging', watts = 7200 } = {}) {
  return withDb((db) => {
    const at = new Date().toISOString();
    db.prepare(`INSERT OR REPLACE INTO home_catalog (equipmentId, name, zonePath, type, guestSwitchable, readingsJson, lastSeenAt, goneAt)
      VALUES (?, 'Prise garage E2E', 'Garage', 'ev_charger', 0, '[]', ?, NULL)`).run(equipmentId, at);
    const put = db.prepare(`INSERT OR REPLACE INTO home_readings (equipmentId, alias, valueJson, unit, measuredAt, receivedAt, samplesJson)
      VALUES (?, ?, ?, ?, ?, ?, '[]')`);
    put.run(equipmentId, 'energy', JSON.stringify(energy), 'kWh', at, at);
    put.run(equipmentId, 'vehicle', JSON.stringify(vehicle), null, at, at);
    put.run(equipmentId, 'power', JSON.stringify(watts), 'W', at, at);
    db.prepare('INSERT OR IGNORE INTO home_connector_state (id) VALUES (1)').run();
    db.prepare('UPDATE home_connector_state SET lastPollAt = ?, lastReadingsAt = ? WHERE id = 1').run(at, at);
  });
}

/** Takes the garage socket away again: its catalogue row and readings. */
function removeEvSocket(equipmentId = 'ev-e2e') {
  return withDb((db) => {
    db.prepare('DELETE FROM home_readings WHERE equipmentId = ?').run(equipmentId);
    db.prepare('DELETE FROM home_catalog WHERE equipmentId = ?').run(equipmentId);
  });
}

/** The code printed on a lodging's poster (`/l/<code>`): the API only says that there is one. */
function lodgingCodeOf(propertyId) {
  return withDb((db) => db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = ?').get(propertyId).lodgingCode);
}

module.exports = {
  lodgingCodeOf,
  seedEvSocket,
  removeEvSocket,
  cancelSeededPaymentLink,
  seedVoucherHold,
  seedPromoUse,
  seedOpenPaymentLink,
  seedPerPersonOption,
  simulateBackgroundWrite,
  backdateReservation,
  resetVatRegime,
  setFranchiseRegime,
  seedBankCredits,
  clearBankSeed,
  seedMollieSettlement,
  enableGeneralDeposit,
  enablePropertyDeposit,
  setReservationAmounts,
  seedPlatformChannel,
  setCompanySetting,
  seedCateringOptions,
  setPublicUrl,
  markIcalImported,
  setPlatformPayout,
  seedPendingDateDrift,
  seedPendingCancellation,
  setLinenStock,
  seedBedLinenOption,
  removeBedLinenOption,
  seedClosure,
  setAllowEditPastReservations,
  lockIcalReservation,
  setReservationDates,
  seedEmailLog,
  setEmailLanguage,
  setClientEmailLanguage,
};
