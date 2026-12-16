/**
 * Guarded writes of the optional reservation columns (sale figures, discount, breakfast time, email
 * language, complement overrides, reservation number…), shared by insertReservation and
 * updateReservation.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { formatTimeShort } = require('../../../shared/dateFr');
const { generateReservationNumber } = require('../utils/reservationNumber');
const { saleFiguresOf, soldPartyOf } = require('../../pricing/utils/pricing/storedSaleFigures');
const { discountAmountCentsOf } = require('../../pricing/utils/pricing/discounts');
const { hasStayDiscountFields, stayDiscountFields } = require('../../pricing/utils/stayDiscountInput');
const { stayDiscountColumnsOf, extrasShareCentsOf } = require('../../pricing/utils/stayDiscountStored');
const { syncStayLines } = require('../../pricing/models/pricingStayLines');
const { toCents } = require('../../../shared/money');
const { hasLineId } = require('../utils/lineRowTarget');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');

function build(ctx) {
  const { HAS_ADDED_GUESTS_TAX, HAS_COMPLEMENT_DEFERRED, HAS_COMPLEMENT_OVERRIDES, HAS_DISCOUNT_TARGET, HAS_EMAIL_LANGUAGE, HAS_EXTRA_GUEST_COMPLEMENT, HAS_RESERVATION_BREAKFAST_TIME, HAS_RESERVATION_NUMBER, HAS_SALE_FIGURES, HAS_STAY_DISCOUNT, database, model } = ctx;
  function persistExtraGuestComplement(reservationId, quote, { complementPaid = false } = {}) {
    if (!HAS_EXTRA_GUEST_COMPLEMENT || !quote) return;
    if (HAS_ADDED_GUESTS_TAX) {
      const frozen = soldPartyOf(quote);
      const soldParty = frozen == null ? null : JSON.stringify(frozen);
      database.prepare(`UPDATE reservations SET platformPaidAdults = ?, platformPaidOccupants = ?,
          touristTaxAddedGuestsAmount = ?, touristTaxAddedGuestsAdults = ?,
          touristTaxSoldParty = CASE WHEN ? IS NULL THEN touristTaxSoldParty ELSE ? END WHERE id = ?`)
        .run(
          quote.platformPaidAdults ?? null,
          quote.platformPaidOccupants ?? null,
          Number(quote.touristTaxAddedGuestsAmount || 0),
          Number(quote.touristTaxAddedGuestsAdults || 0),
          soldParty,
          soldParty,
          reservationId,
        );
    }
    if (complementPaid) {
      database.prepare('UPDATE reservations SET platformPaidGuests = ? WHERE id = ?')
        .run(quote.platformPaidGuests ?? null, reservationId);
      return;
    }
    database.prepare(`
      UPDATE reservations SET platformPaidGuests = ?, extraGuestComplementSurcharge = ?, extraGuestComplementCount = ?
       WHERE id = ?
    `).run(
      quote.platformPaidGuests ?? null,
      Number(quote.extraGuestComplementOriginal || 0),
      Number(quote.extraGuestComplementCount || 0),
      reservationId,
    );
  }
  function persistSaleFigures(reservationId, quote) {
    if (!HAS_SALE_FIGURES || !quote) return;
    const figures = saleFiguresOf(quote);
    const text = (record) => (record ? JSON.stringify(record) : null);
    database.prepare('UPDATE reservations SET storedExtraGuests = ?, storedTouristTax = ? WHERE id = ?')
      .run(text(figures && figures.extraGuests), text(figures && figures.touristTax), reservationId);
  }
  // Rule 16: a fixed amount of the stay discount, in cents; NULL when the discount is a percent.
  function persistDiscountTarget(reservationId, payload) {
    if (!HAS_DISCOUNT_TARGET || !payload) return;
    if (payload.discountTarget !== undefined) {
      const target = ['extras', 'all'].includes(payload.discountTarget) ? payload.discountTarget : 'nights';
      database.prepare('UPDATE reservations SET discountTarget = ? WHERE id = ?').run(target, reservationId);
    }
    if (payload.discountAmountCents !== undefined) {
      database.prepare('UPDATE reservations SET discountAmountCents = ? WHERE id = ?').run(discountAmountCentsOf(payload.discountAmountCents), reservationId);
    }
  }
  function persistStayDiscount(reservationId, payload, quote = null) {
    if (!HAS_STAY_DISCOUNT) return;
    if (hasStayDiscountFields(payload)) {
      const fields = stayDiscountFields(payload);
      database.prepare('UPDATE reservations SET stayDiscountMode = ?, stayDiscountValue = ?, stayDiscountLabel = ? WHERE id = ?')
        .run(fields.stayDiscountMode, fields.stayDiscountValue, fields.stayDiscountLabel, reservationId);
    }
    if (quote) {
      const money = stayDiscountColumnsOf(quote);
      database.prepare('UPDATE reservations SET stayDiscountAmount = ?, stayDiscountShares = ? WHERE id = ?').run(money.stayDiscountAmount, money.stayDiscountShares, reservationId);
    }
  }
  function hadStayDiscount(reservationId) {
    if (!HAS_STAY_DISCOUNT) return false;
    const stored = database.prepare('SELECT stayDiscountAmount FROM reservations WHERE id = ?').get(reservationId);
    return Boolean(stored && Number(stored.stayDiscountAmount || 0) > 0);
  }
  // Rule 74: « Hébergement » and « Taxe de séjour » follow the quote a save writes; an amendment of an existing line is journaled.
  function persistStayLines(reservationId, quote, { journal = false } = {}) {
    const euros = toCents;
    // Rule 7 — « Hébergement » is the accommodation less its own share of the stay discount; the options' and resources' shares ride the sale detail's
    // separate « Réduction sur le séjour » entry, so the stored lines still add up to the final price.
    const accommodation = Math.max(0, euros(quote.finalPrice) + extrasShareCentsOf(quote) - euros(quote.optionsTotal) - euros(quote.resourcesTotal));
    const changes = syncStayLines(database, reservationId, { totals: { accommodation, touristTax: euros(quote.touristTaxTotal) } });
    if (!journal) return;
    const text = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
    const amended = changes.filter((change) => change.fromCents != null);
    if (amended.length) {
      model.addHistoryEntry(reservationId, 'update', amended.map((change) => ({ field: `stayLine:${change.kind}`, label: change.label, from: text(change.fromCents), to: text(change.toCents) })));
    }
  }
  function persistBreakfastTime(reservationId, payload) {
    if (!HAS_RESERVATION_BREAKFAST_TIME || !payload || payload.breakfastTime === undefined) return;
    const raw = String(payload.breakfastTime || '').trim();
    const value = raw === '' ? null : (formatTimeShort(raw) || null); // '' / invalid → NULL = use option default
    database.prepare('UPDATE reservations SET breakfastTime = ? WHERE id = ?').run(value, reservationId);
    applyBreakfastTimeToOccurrences(reservationId, value);
  }
  // specs/sas/sas-breakfast-time-applies.md §3 — the breakfast hour of a stay lives in TWO places since the
  // planning cards shipped: `reservations.breakfastTime` and, per served morning, the `time` of the
  // breakfast option's `cardOccurrences`. The planning card and the push notice read the occurrence, so
  // a new hour that only lands on the reservation is invisible. Writing the hour therefore rewrites
  // every occurrence of the stay; clearing it puts them back on the option default. Guarded: no
  // `cardOccurrences` column, no breakfast option, or no stored occurrence → no-op.
  function applyBreakfastTimeToOccurrences(reservationId, timeOrNull) {
    let optionRows;
    try {
      // Rule 85: every line of the breakfast option carries moments of its own, and the hour of the stay applies to all of them.
      optionRows = database.prepare(`
        SELECT ${hasLineId(database, 'reservation_options') ? 'ro.lineId AS lineId, ' : ''}ro.optionId AS optionId, ro.cardOccurrences AS cardOccurrences, o.breakfastTime AS optionTime
          FROM reservation_options ro JOIN read_options o ON o.id = ro.optionId
         WHERE ro.reservationId = ? AND o.autoOptionType = 'breakfast'
         ORDER BY ro.optionId${hasLineId(database, 'reservation_options') ? ', ro.lineId' : ''}
      `).all(reservationId);
    } catch { return; } // minimal test schema without cardOccurrences / autoOptionType
    // Only the first breakfast option (by id), as before: the second sale of THAT option is another line of it, not another option.
    for (const optionRow of optionRows.filter((row) => row.optionId === optionRows[0].optionId)) {
      if (!optionRow.cardOccurrences) continue;
      let occurrences = [];
      try { occurrences = JSON.parse(optionRow.cardOccurrences) || []; } catch { continue; }
      if (!Array.isArray(occurrences) || occurrences.length === 0) continue;
      const nextTime = timeOrNull || formatTimeShort(optionRow.optionTime) || '09:00';
      const next = occurrences.map((occ) => ({ ...occ, time: nextTime }));
      database.prepare(`UPDATE reservation_options SET cardOccurrences = ? WHERE ${optionRow.lineId != null ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}`)
        .run(JSON.stringify(next), ...(optionRow.lineId != null ? [optionRow.lineId] : [reservationId, optionRow.optionId]));
    }
  }
  function persistEmailLanguage(reservationId, payload) {
    if (!HAS_EMAIL_LANGUAGE || !payload || payload.emailLanguage === undefined) return;
    const value = String(payload.emailLanguage || '').toLowerCase() === 'en' ? 'en' : 'fr';
    database.prepare('UPDATE reservations SET emailLanguage = ? WHERE id = ?').run(value, reservationId);
  }
  // specs/sas/adjustable-complement-amounts.md §3.1 rule 3 — '' / null = « no adjustment », i.e. the bucket
  // keeps whatever the engine (or the sum of the lines) produces. `undefined` means « the caller
  // didn't say », so the stored value is left alone; an explicit '' clears it.
  const toOverride = (v) => (v === undefined ? undefined
    : (v === null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v))));
  function persistComplementOverrides(reservationId, { complementAmountOverride, endOfStayComplementAmountOverride } = {}) {
    if (!HAS_COMPLEMENT_OVERRIDES) return;
    const arrival = toOverride(complementAmountOverride);
    const endOfStay = toOverride(endOfStayComplementAmountOverride);
    if (arrival !== undefined) {
      database.prepare("UPDATE reservations SET complementAmountOverride = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(arrival, reservationId);
    }
    if (endOfStay !== undefined) {
      database.prepare("UPDATE reservations SET endOfStayComplementAmountOverride = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(endOfStay, reservationId);
      // The adjustment materialises as a detail line, so the stored amount has to be rebuilt right
      // away — and NOT through `syncMidStayComplement`, whose « already collected » guard would skip
      // a correction made precisely because the money was collected wrong (§3.3 rule 22).
      model.applyEndOfStayAdjustment(reservationId);
    }
  }
  // specs/sas/adjustable-complement-amounts.md §3.1 rule 4 + §3.2 — le montant annoncé a le dernier mot.
  // Les SAS déplacent `complementAmount` EN DIRECT, hors moteur de prix (le commit du SAS arrivée qui
  // ajoute ses lignes, « Offrir » qui en passe une à 0) : sans ce rappel, un passage au SAS effacerait
  // silencieusement l'ajustement jusqu'au prochain enregistrement de la fiche, et la ventilation
  // comptable stockée resterait accrochée à un montant qui n'existe plus.
  // `autoAmount` = ce que le SAS vient d'écrire, c'est-à-dire le montant du moteur sans l'ajustement :
  // c'est la base sur laquelle la ventilation se recalcule.
  function reapplyComplementOverride(reservationId, autoAmount) {
    if (!HAS_COMPLEMENT_OVERRIDES) return;
    const row = database.prepare('SELECT complementAmount, complementAmountOverride FROM reservations WHERE id = ?').get(reservationId);
    if (!row || row.complementAmountOverride == null) return;
    const target = Math.max(0, round2(row.complementAmountOverride));
    if (round2(row.complementAmount) !== target) {
      database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(target, reservationId);
    }
    model.syncComplementAllocation(reservationId, { autoAmount });
  }
  function persistComplementDeferred(reservationId, deferred) {
    if (!HAS_COMPLEMENT_DEFERRED) return;
    database.prepare("UPDATE reservations SET complementDeferredToCheckout = ?, updatedAt = datetime('now') WHERE id = ?")
      .run(deferred ? 1 : 0, reservationId);
  }
  // Applied after the core INSERT/UPDATE (like persistBreakfastTime). Rules:
  //   - only `kind='reservation'` rows get a number (devis keep devisNumber);
  //   - a non-empty `payload.reservationNumber` is an operator override → stored verbatim (trimmed).
  //     Uniqueness is enforced by the controller (→ 400) before we get here; the partial unique index
  //     is the last-resort guard;
  //   - otherwise (undefined / blank) keep the existing number, and GENERATE one when missing — this
  //     covers creation AND devis→reservation conversion (kind just flipped, still numberless).
  function persistReservationNumber(reservationId, payload) {
    if (!HAS_RESERVATION_NUMBER) return;
    const row = database.prepare('SELECT reservationNumber, kind FROM reservations WHERE id = ?').get(reservationId);
    if (!row || row.kind !== 'reservation') return;
    const override = payload && payload.reservationNumber != null ? String(payload.reservationNumber).trim() : '';
    if (override) {
      database.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?').run(override, reservationId);
      return;
    }
    if (!row.reservationNumber) {
      database.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?')
        .run(generateReservationNumber(database), reservationId);
    }
  }
  return { hadStayDiscount, persistBreakfastTime, persistComplementDeferred, persistComplementOverrides, persistDiscountTarget, persistEmailLanguage, persistExtraGuestComplement, persistReservationNumber, persistSaleFigures, persistStayDiscount, persistStayLines, reapplyComplementOverride };
}

module.exports = { build };
