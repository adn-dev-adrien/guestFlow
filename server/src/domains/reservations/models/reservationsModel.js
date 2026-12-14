/**
 * Reservations model — the sole DB access layer for the reservations domain
 * (reservations + reservation_options / reservation_custom_options / reservation_resources /
 * reservation_nights / reservation_history), plus the availability/capacity queries.
 *
 * Factory `create(db)` (+ a default bound to the production database), mirroring settingsModel.
 * SQL is moved verbatim from the former routes/reservations.js to preserve behavior exactly.
 */

const { todayIso: localTodayIso, stayHasEnded } = require('../../../shared/localDate');
const { syncStay: syncAllocations } = require('../../payments/utils/paymentAllocationsSync');
const { usableNumber } = require('../../pricing/utils/lineInputBounds');
const db = require('../../../database');
const sessionPlacement = require('../utils/sessionPlacement');
const { capitalizeFirst } = require('../../emails/utils/textFormatters');
const { cautionDefaultOf } = require('../utils/stayComposers');
const { formatPlatformName, registerDirectChannelSql, isChoreFreeChannel, isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const { createFreeUnitsLedger } = require('../../pricing/utils/pricing/allowances');
const { originDisplay, platformDisplayName } = require('../utils/attributionChannel');
const { formatTimeShort, formatDateNumeric } = require('../../../shared/dateFr');
const { paymentMarkEntries } = require('../../payments/utils/paymentMarkHistory');
const { timeToHour, addIsoDays, getNightBlocksFromTimes, EARLY_CHECKIN_BLOCK_HOUR, LATE_CHECKOUT_BLOCK_HOUR } = require('../utils/occupancy');
const { heldStays } = require('../utils/stayHolds');
const { peakCotsHeld, peakResourceHeld, cotsRefusal, resourceRefusal } = require('../../catalogue/utils/stockPeak');
const { CUSTOM_OPTION_SIGNATURE_BASE, getOptionsSignature, getResourcesSignature, buildHistoryRows } = require('../utils/reservationAudit');
const { computeBedLinenAlert } = require('../../catalogue/utils/bedLinenAdequacy');
const { LINEN } = require('../../../plugins/hostSupport/plugins');
const { computePaymentStatus } = require('../../payments/utils/paymentStatus');
const { writeTouristTaxSnapshot } = require('../../pricing/utils/touristTaxFreeze');
const { generateReservationNumber } = require('../utils/reservationNumber');
const { isPlatformCollectingTouristTax } = require('../../pricing/utils/pricing');
const { saleFiguresOf, soldPartyOf } = require('../../pricing/utils/pricing/storedSaleFigures');
const { create: createCatalogueProvider } = require('../ports/catalogueProvider');
const { isNamedChannel } = require('../../catalogue/utils/saleChannel');
const { isCleaningOption } = require('../../pricing/utils/cleaningOption');
const { buildCheckoutComplement, END_OF_STAY_CLEANING_LABEL } = require('../utils/checkoutComplement');
const {
  buildExtrasBaseline, arrivalBaselineOf, mergeMidStayIntoDetail, parseBaseline, extraLineKey,
  buildMidStayLine, parseNotes, nextNoteId, storedMidStayLines, resolveMidStaySplit, MID_STAY_SOURCE, settledByKey, notePaidOnlineReason,
} = require('../utils/midStayExtras');
const { buildEditLock } = require('../utils/midStayExtrasWindow');
const {
  priceOptionSale, priceCatalogueUpsell, billablePersons, buildSasSaleOffers, offeredSaleOptionIds,
} = require('../utils/sasOptionSale');
const { CATERING_CATEGORY } = require('../../catalogue/models/optionCategoriesMigration');
const { syncDepartureChargeLines, notDepartureCharge } = require('../utils/departureChargeLines');
const { numberedLabel } = require('../../pricing/utils/pricing/storedLines');
const { INSTALLMENT_REST_LABEL } = require('../../pricing/utils/pricing/settlement');
const { typedCountOf, displayCountOf } = require('../utils/typedCounts');
const { stampComplementPaidSplit, readComplementPaidSplit } = require('../utils/complementPaidSplit');
const { settleTaxFall } = require('../../pricing/utils/touristTaxFallBooking');
const { parseRemovedLineContribs } = require('../utils/removedLineContribs');
const { reconcileEndOfStayLines, isAdjustmentLine } = require('../utils/endOfStayAdjustment');
const {
  realOfStoredLine, classifyStoredLines, storeLine, keepRealLines, recalledArrivalAfter, isRecalled,
} = require('../utils/departureSasPlan');
const { splitComplementByPoste, allocateComplementAdjustment, parseComplementAllocation } = require('../utils/complementAllocation');
const { buildOperationalCollection } = require('../../payments/utils/operationalCollection');
const stayClockModel = require('./stayClockModel');
const { discountAmountCentsOf } = require('../../pricing/utils/pricing/discounts');
const { hasStayDiscountFields, stayDiscountFields, stayDiscountOf, stayDiscountHistoryText } = require('../../pricing/utils/stayDiscountInput');
const { stayDiscountColumnsOf, extrasShareCentsOf } = require('../../pricing/utils/stayDiscountStored');
const { syncStayLines } = require('../../pricing/models/pricingLinesMigration');
const { toCents } = require('../../../shared/money');
const { dayPassed } = require('../../pricing/utils/pricing/stayClock');
const { bucketStates } = require('../utils/reservationSettlement');
const { resolveStayPayment } = require('../utils/stayPayment');
const { serialiseGroup, groupCovers, parseGroup, collectibleArrivalBuckets } = require('../utils/arrivalPaymentGroup');
const { isCheckoutDone } = require('../utils/endOfStayCheckout');
const { clearContribsOnUnflip, captureBucketSplit } = require('../../payments/utils/forceItemContribsCapture');
const { buildArrivalPaymentDetail } = require('../utils/arrivalPaymentDetail');
const { ADDED_GUESTS_TAX_LABEL } = require('../../calendar/utils/platformPaidGuests');
const { resolveArrivalPaymentAdjustment } = require('../utils/arrivalPaymentAdjustment');
const { upsellOutcome, arrivalComplementAfter } = require('../utils/arrivalSasPlan');
const bookingLinesModel = require('./bookingLinesModel');
const { buildModel: createOptionsModel } = require('../../catalogue/models/optionsModel');

// Label of the bath-linen line the arrival SAS may add (shared by the commit + the re-open
// reconstruction, like « Ménage »). specs/linen/sas-bath-linen-upsell.md §3.1 rule 4.
const BATH_LINEN_LABEL = 'Linge de toilette';
const BATHROBE_LABEL = 'Peignoir';
// The upsells of the arrival SAS, one list: the ménage, the linge de toilette and the peignoir (specs/linen/bathrobe-stay-option.md rule 10).
// Each is an intent (`added` tri-state, `offered`) and, for the two linen ones, a count.
const SAS_UPSELL_NAMES = ['cleaning', 'bathLinen', 'bathrobe'];
const upsellIntentsOf = (input = {}) => ({
  cleaning: { wanted: input.cleaningAdded, offered: input.cleaningOffered },
  bathLinen: { wanted: input.bathLinenAdded, offered: input.bathLinenOffered, count: input.bathLinenPersons },
  bathrobe: { wanted: input.bathrobeAdded, offered: input.bathrobeOffered, count: input.bathrobeCount },
});
const upsellLabelOf = (name, offer) => (name === 'cleaning' ? 'Ménage' : (name === 'bathLinen' ? BATH_LINEN_LABEL : ((offer && offer.title) || BATHROBE_LABEL)));
const upsellCountsOf = (intents) => ({ bathLinen: intents.bathLinen.count, bathrobe: intents.bathrobe.count });
const upsellIdsOf = (upsells) => new Set(SAS_UPSELL_NAMES.map((name) => upsells[name] && upsells[name].optionId).filter((id) => id != null).map(Number));
const anyUpsellDecided = (intents) => SAS_UPSELL_NAMES.some((name) => intents[name].wanted !== undefined);
const establishmentClosuresModel = require('../../calendar/models/establishmentClosuresModel');
const { carriesMoney, cautionBlocker, withConvertedDevis, MONEY_MESSAGE } = require('../../clients/utils/deletionGuard');
const { buildHistoryNameContext } = require('./historyNamesModel');
const { dropBathLinenGhost } = require('../../catalogue/utils/bathLinenGhostLine');
const { hasLineId, articleRowWhere } = require('../utils/lineRowTarget');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { roundMoneyStrict, roundMoneyOrZero: num, roundMoneyStrict: r2 } = require('../../../shared/money');

// specs/platforms/platform-per-echeance-commission.md rule 3 — a commission is clamped to its échéance (net cash
// ≥ 0). The engine clamps it (`quote.<field>`), so the stored figure is the engine's whenever it gave
// one: storing the raw input let a 100 € commission on a 0 € acompte reach finance as a −100 € net.
function storedCommission(input, engineValue) {
  const entered = Math.max(0, Number(input));
  return engineValue != null && Number.isFinite(Number(engineValue)) ? Math.min(entered, Number(engineValue)) : entered;
}

// Origin shown on the « Nouvelles réservations » dashboard card (specs/planning/dashboard-ical-new-reservations.md
// rule 9): the iCal source, else « Site » for a paid website devis, else the channel set on the fiche.
function newReservationOriginLabel(row) {
  if (row.sourceType === 'ical') {
    return String(row.sourceName || '').trim()
      || (row.sourcePlatformKey ? formatPlatformName(row.sourcePlatformKey) : '');
  }
  if (row.siteDevisId) return 'Site';
  const platform = String(row.platform || '').trim();
  if (!platform) return '';
  return platform.toLowerCase() === 'direct' ? 'Direct' : platformDisplayName(platform);
}

// End-of-stay complement detail (JSON array) → lines, tolerant to NULL / legacy garbage.
function parseDetailLines(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

// Business error the controller maps to a 409 with its code (specs/sas/mid-stay-notes.md §4.3).
// specs/payments/disable-deposit-per-reservation.md rule 2 — no acompte, no acompte deadline. The posted date is
// only a fallback for a deposit the engine priced without dating it; it never survives a zero deposit.
function storedDepositDueDate(quote, postedDepositDueDate) {
  if (!(round2(quote.depositAmount) > 0)) return null;
  return quote.depositDueDate || postedDepositDueDate || null;
}

function midStayError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// Platform-sourced reservations carry `clientGrossAmount` (what the guest paid the platform, TTC).
// The owner's net stays in `finalPrice`. Commission = gross − net (clipped to 0). Null on direct bookings
// and on platform bookings without a recorded gross.
// specs/payments/caution-live-from-property.md §3 — the caution amount a reservation displays is LIVE from the
// property's current `defaultCautionAmount` until the caution is received, then FROZEN to the amount
// actually collected (stored in `reservations.cautionAmount`, frozen at receipt). Expects a row carrying
// `cautionReceived`, `cautionAmount` and `propertyDefaultCautionAmount`.
// specs/sas/arrival-departure-sas.md rule 31 — a stay whose check-in answered « Non » takes no caution: 0 until one is received.
function resolveEffectiveCaution(row) {
  if (!row) return 0;
  if (Number(row.cautionReceived || 0) === 1) return Number(row.cautionAmount || 0);
  if (Number(row.cautionWaived || 0) === 1) return 0;
  return Number(row.propertyDefaultCautionAmount || 0);
}

function deriveCommissionAmount(row) {
  if (!row) return null;
  if (String(row.platform || '').toLowerCase() === 'direct') return null;
  if (row.clientGrossAmount == null) return null;
  const gross = Number(row.clientGrossAmount);
  if (!Number.isFinite(gross)) return null;
  const net = Number(row.finalPrice || 0);
  return Math.max(0, roundMoneyStrict(gross - net));
}

// specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 6 — itemise the arrival complement from a
// detailed reservation (the shape returned by getByIdWithDetails). Lines = the in-complement (non-offered)
// options / resources / custom options + the tourist-tax-in-complement line + a remainder line so the
// listed detail always sums to the authoritative `complementAmount`. Pure → unit-tested.
//
// specs/sas/sas-offer-complement-lines.md §4.3 — every line carries a `ref` = the row behind it, which is
// what lets the SAS offer it. With `includeOffered` (SAS payload only) the already-offered extras are
// listed too, at `amount: 0` with their real price in `originalAmount`, so a gesture can be undone; the
// listed detail still sums to `complementAmount`. Every other consumer (J-2 email, recall display) keeps
// the billed-lines-only view.
// Les extras d'une réservation détaillée, dans la forme que `midStayExtras` sait découper
// (`readExtraLines` fait le même travail depuis SQL ; ici la réservation est déjà chargée).
// Rule 85: the `lineKey` a later sale of an article carries (the article's first line keeps the legacy key, so it has none).
function laterLineKeys(table, rows) {
  const stored = (rows || []).filter((row) => Number(row.isCustom || 0) !== 1 && row.lineId != null);
  return new Map(keyLines(table, stored).filter((entry) => entry.key.startsWith('line:')).map((entry) => [entry.row, entry.key]));
}

function readExtraLinesFromDetailed(r) {
  const optionKeys = laterLineKeys('reservation_options', r.options);
  const resourceKeys = laterLineKeys('reservation_resources', r.resources);
  return [
    ...(r.options || []).map((o) => (Number(o.isCustom || 0) === 1
      ? {
        isCustom: true, title: o.description || o.title,
        totalPrice: Number(o.offered || 0) === 1 ? 0 : num(o.totalPrice != null ? o.totalPrice : o.amount),
        offered: Number(o.offered || 0), inComplement: Number(o.inComplement || 0),
      }
      : {
        optionId: Number(o.optionId),
        ...(optionKeys.has(o) ? { lineKey: optionKeys.get(o) } : {}),
        totalPrice: Number(o.offered || 0) === 1 ? 0 : num(o.totalPrice),
        offered: Number(o.offered || 0), inComplement: Number(o.inComplement || 0),
      })),
    ...(r.resources || []).map((res) => ({
      resourceId: Number(res.resourceId),
      ...(resourceKeys.has(res) ? { lineKey: resourceKeys.get(res) } : {}),
      totalPrice: Number(res.offered || 0) === 1 ? 0 : num(res.totalPrice),
      offered: Number(res.offered || 0), inComplement: Number(res.inComplement || 0),
    })),
  ];
}

// specs/payments/single-payment-at-check-in.md rule 8bis — un paiement unique qui se dissout doit le DIRE.
//
// La dissolution est silencieuse depuis la v2.9.0 : le groupe disparaissait sans une ligne
// d'historique, si bien qu'un opérateur voyait son encaissement s'évaporer sans aucun moyen de savoir
// ce qui l'avait effacé. C'est ce silence qui a rendu les bugs de 2026-08-31 (l'enregistrement de la
// fiche, puis le SAS départ) impossibles à diagnostiquer depuis l'interface — il a fallu lire la base
// de production. La trace ne corrige aucun comportement : elle rend le comportement visible.
const { ARRIVAL_BUCKET_LABELS, historyMoney } = require('../utils/arrivalPaymentHistoryText');
const { markReadsSaleLines } = require('../../catalogue/utils/saleLinesReaders');

function traceGroupDissolved(database, reservationId, group, bucket) {
  if (!group) return;
  const covered = group.buckets.map((b) => ARRIVAL_BUCKET_LABELS[b] || b).join(', ');
  const cause = bucket
    ? `« ${ARRIVAL_BUCKET_LABELS[bucket] || bucket} » n'est plus encaissé`
    : 'aucune échéance ne le porte plus';
  try {
    database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
      .run(reservationId, 'update', JSON.stringify([{
        field: 'arrivalPayment',
        label: "Paiement unique à l'arrivée",
        fromText: `${historyMoney(group.total)} le ${formatDateNumeric(group.at)} (${covered})`,
        toText: `dissous — ${cause}`,
      }]));
  } catch {
    // Pas de table d'historique (schémas de test minimaux) : la dissolution tient quand même.
  }
}

// specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — le marqueur d'appartenance du
// complément de fin de séjour : 1 = « c'est le SAS départ qui l'a encaissé », et lui seul peut donc le
// dé-payer. Miroir exact de `complementPaidAtArrival` côté arrivée. Gardés : plusieurs schémas de test
// minimaux n'ont pas la colonne, et l'encaissement lui-même ne doit pas en dépendre.
function markEndOfStayPaidAtDeparture(database, reservationId, value) {
  try {
    database.prepare('UPDATE reservations SET endOfStayComplementPaidAtDeparture = ? WHERE id = ?')
      .run(value ? 1 : 0, reservationId);
  } catch {
    // Pas de colonne ici : l'encaissement tient quand même.
  }
}

// specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 11 (audit R26 H1) — the end-of-stay complement is collected (books or
// caisse interne) and the departure SAS did not settle it: a row without the marker column reads as the SAS's own, as below.
function endOfStayCollectedElsewhere(row) {
  if (!row) return false;
  const collected = Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1;
  return collected && Number(row.endOfStayComplementPaidAtDeparture ?? 1) !== 1;
}

// Sans la colonne, on retombe sur le comportement d'avant la règle 9bis (le SAS défait ce qu'il
// trouve) : c'est le cas des schémas minimaux, qui ne connaissent aucun autre encaisseur.
function settledByThisSas(database, reservationId) {
  try {
    const row = database.prepare('SELECT endOfStayComplementPaidAtDeparture AS m FROM reservations WHERE id = ?').get(reservationId);
    return Number(row?.m || 0) === 1;
  } catch {
    return true;
  }
}

// specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — the réduction and the pourboire belong to
// ONE payment; when that payment goes, they go with it. Guarded: several minimal test schemas have
// neither column, and there is then nothing to clear.
function clearArrivalPaymentAdjustment(database, reservationId) {
  try {
    database.prepare("UPDATE reservations SET arrivalPaymentReduction = NULL, arrivalPaymentTip = NULL, updatedAt = datetime('now') WHERE id = ?")
      .run(reservationId);
  } catch {
    // No adjustment columns here: nothing to clear.
  }
}

// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 23 — a tax forced to the complement or collected on
// arrival is whole there and keeps its name; the engine counts no addition on those.
function complementTaxIsAddition(r, tax) {
  const added = round2(r.touristTaxAddedGuestsAmount || 0);
  return added > 0 && round2(tax) === added;
}

const installmentRestOf = (r, room) => require('../../payments/utils/installmentPlan').restOfPlan(r, room);

function arrivalComplementDetailFromReservation(r, { includeOffered = false, withLineIds = false } = {}) {
  if (!r) return { amount: 0, paid: 0, detail: [] };
  const lines = [];
  // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.2 — une ligne « en complément » peut avoir
  // déjà quitté le complément d'ARRIVÉE : la part vendue en cours de séjour est facturée en fin de
  // séjour. La lister ici à son prix plein la faisait apparaître DEUX FOIS sur la carte fusionnée
  // (une fois côté arrivée, une fois côté fin de séjour) et rompait l'invariant de cette fonction —
  // « le détail somme au montant du complément » (Adrien, 2026-08-22). On retire donc la part
  // déplacée, clé par clé, avec le même découpage que le moteur et la comptabilité.
  const midStayByKey = { ...(resolveMidStaySplit(readExtraLinesFromDetailed(r), {
    baseline: r.arrivalExtrasBaseline,
    settled: Number(r.endOfStayComplementPaid || 0) === 1 || Number(r.endOfStayComplementPaidCash || 0) === 1,
    storedLines: storedMidStayLines(r.endOfStayComplementDetail),
    notes: r.midStaySettledNotes,
  }).byKey || {}) };
  // Consommée au fur et à mesure : deux lignes personnalisées de même libellé partagent une clé.
  const withoutMidStay = (line, real) => {
    const key = extraLineKey(line);
    const moved = Math.min(real, round2(midStayByKey[key] || 0));
    if (moved <= 0) return real;
    midStayByKey[key] = round2(midStayByKey[key] - moved);
    return round2(real - moved);
  };
  // `qty`/`unitPrice`/`kind` (specs/emails/j2-email-coffee-and-sas-complement.md) are additive: they let the
  // J-2 email render the same « label : qté × prix = total » lines as the SAS recap, and localise the
  // system labels (tax / remainder) per language. Existing consumers reading `label`/`amount` are
  // unaffected. `qty` mirrors the SAS: billedUnits, else quantity, else 1.
  const optionKeys = laterLineKeys('reservation_options', r.options);
  const resourceKeys = laterLineKeys('reservation_resources', r.resources);
  for (const o of (r.options || [])) {
    if (Number(o.inComplement || 0) !== 1) continue;
    const offered = Number(o.offered || 0) === 1;
    if (offered && !includeOffered) continue;
    const isCustom = Number(o.isCustom || 0) === 1;
    const full = round2(offered
      ? (o.originalTotalPrice != null ? o.originalTotalPrice : o.totalPrice)
      : (o.totalPrice != null ? o.totalPrice : o.originalTotalPrice));
    const real = offered ? full : withoutMidStay(
      isCustom ? { isCustom: true, title: o.description || o.title } : { optionId: Number(o.optionId), ...(optionKeys.has(o) ? { lineKey: optionKeys.get(o) } : {}) },
      full,
    );
    if (real <= 0) continue;
    lines.push({
      kind: 'option', label: String(o.title || o.description || 'Extra').trim(),
      qty: Number(o.billedUnits || o.quantity || 1), unitPrice: round2(o.unitPrice),
      amount: offered ? 0 : real,
      ref: { kind: isCustom ? 'custom' : 'option', id: Number(isCustom ? o.customOptionId : o.optionId), ...(withLineIds && !isCustom && o.lineId != null ? { lineId: Number(o.lineId) } : {}) },
      ...(offered ? { offered: 1, originalAmount: real } : {}),
    });
  }
  for (const res of (r.resources || [])) {
    if (Number(res.inComplement || 0) !== 1) continue;
    const offered = Number(res.offered || 0) === 1;
    if (offered && !includeOffered) continue;
    const full = round2(offered
      ? (res.originalTotalPrice != null ? res.originalTotalPrice : res.totalPrice)
      : (res.totalPrice != null ? res.totalPrice : res.originalTotalPrice));
    const real = offered ? full : withoutMidStay({ resourceId: Number(res.resourceId), ...(resourceKeys.has(res) ? { lineKey: resourceKeys.get(res) } : {}) }, full);
    if (real <= 0) continue;
    lines.push({
      kind: 'resource', label: String(res.name || 'Ressource').trim(),
      qty: Number(res.billedUnits || res.quantity || 1), unitPrice: round2(res.unitPrice),
      amount: offered ? 0 : real,
      ref: { kind: 'resource', id: Number(res.resourceId), ...(withLineIds && res.lineId != null ? { lineId: Number(res.lineId) } : {}) },
      ...(offered ? { offered: 1, originalAmount: real } : {}),
    });
  }
  // specs/platforms/platform-extra-guest-complement.md §3.5 — the guests added after the brut was entered.
  const extraGuestsReal = round2(r.extraGuestComplementSurcharge || 0);
  if (extraGuestsReal > 0) {
    const offered = Number(r.extraGuestSurchargeOffered || 0) === 1;
    if (!offered || includeOffered) {
      const count = Number(r.extraGuestComplementCount || 1);
      lines.push({
        kind: 'extraGuests', label: 'Voyageurs ajoutés',
        qty: count, unitPrice: round2(extraGuestsReal / count),
        amount: offered ? 0 : extraGuestsReal,
        ref: { kind: 'extraGuests', id: 0 },
        ...(offered ? { offered: 1, originalAmount: extraGuestsReal } : {}),
      });
    }
  }
  const tax = round2(r.touristTaxInComplementAmount || 0);
  if (tax > 0) {
    const isAddition = complementTaxIsAddition(r, tax);
    lines.push({
      kind: 'tax', label: isAddition ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour', qty: 1, unitPrice: tax, amount: tax,
      ...(isAddition ? { addedGuests: true } : {}),
    });
  }
  const amount = round2(r.complementAmount || 0);
  const listed = round2(lines.reduce((s, l) => s + l.amount, 0));
  let remainder = round2(amount - listed);
  // Rule 58 — that rest rides this complement on a line of its own; the lines still sum to the complement.
  const planRest = installmentRestOf(r, remainder);
  if (planRest > 0) {
    lines.push({ kind: 'installmentRest', label: INSTALLMENT_REST_LABEL, qty: 1, unitPrice: planRest, amount: planRest });
    remainder = round2(remainder - planRest);
  }
  if (remainder > 0.01) lines.push({ kind: 'remainder', label: "Complément d'arrivée", qty: 1, unitPrice: remainder, amount: remainder });
  return { amount, paid: Number(r.complementPaid || 0) === 1 ? 1 : 0, detail: lines };
}

// specs/plugins/plugins-phase-3a-online-payment.md rule 39 — a bucket collected at arrival retires its open payment link at
// once (rule 23), so a payment landing before the next poll meets a settled bucket instead of a live link.
function retireSettledLinksOf(database) {
  try { require('../../payments/models/paymentLinksModel').buildModel(database).retireSettled(); } catch { /* no link table: nothing to retire */ }
}

function createReservationsModel(database, { arrivalComplementEngine = null } = {}) {
  const catalogue = createCatalogueProvider(database);
  // specs/pricing/pricing-components.md rule 41 — the free units an arrival SAS sale may spend: the grant the stay was sold with (its tariff
  // snapshot), else the lodging's catalogue, on an own-channel stay only — the very grant the fiche's engine reads. The SAS sells an
  // article no fiche line holds (its own earlier line is replaced), so the whole grant is left for it.
  const sasFreeUnitsGrant = (reservationId, res) => {
    if (!Number(res.hasPlatform) || !isDirectChannel(res.platform)) return () => 0;
    const snapshot = bookingLines.getPricingSnapshot(reservationId) || {};
    const lockedOptionsById = new Map((snapshot.lockedOptionLines || []).filter((l) => l && l.optionId != null).map((l) => [Number(l.optionId), l]));
    const ledger = createFreeUnitsLedger({
      lockedTariff: snapshot.lockedTariff || null,
      optionsById: new Map(catalogue.applicableOptions(res.propertyId).map((o) => [Number(o.id), o])),
      lockedOptionsById,
      isDirectBooking: true,
    });
    return (optionId) => ledger.grantedFreeUnitsFor(optionId);
  };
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
  // specs/pricing/pricing-components.md §3 rule 8 — what EXTRA GUESTS and TOURIST TAX gave the save, for a later sale to read as stored.
  // A quote with no records (a halted quote: no night) clears them, so a sale runs the units.
  const HAS_SALE_FIGURES = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'storedTouristTax'); } catch { return false; }
  })();
  function persistSaleFigures(reservationId, quote) {
    if (!HAS_SALE_FIGURES || !quote) return;
    const figures = saleFiguresOf(quote);
    const text = (record) => (record ? JSON.stringify(record) : null);
    database.prepare('UPDATE reservations SET storedExtraGuests = ?, storedTouristTax = ? WHERE id = ?')
      .run(text(figures && figures.extraGuests), text(figures && figures.touristTax), reservationId);
  }
  // Rules 16, 58: the target of the stay discount, written beside the percent. Absent from the payload → what is stored stays.
  const HAS_DISCOUNT_TARGET = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'discountTarget'); } catch { return false; }
  })();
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
  // specs/devis/devis-discount-line.md rules 1, 7, 12: the stay discount line — its three typed columns (absent from the payload → what is stored
  // stays) and, when the save writes the stay's money (`quote` given), the amount and the shares per family the quote took off.
  const HAS_STAY_DISCOUNT = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'stayDiscountShares'); } catch { return false; }
  })();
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
          FROM reservation_options ro JOIN options o ON o.id = ro.optionId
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
  // Per-reservation email language (specs/emails/email-language-fr-en.md). Guarded; 'en' or 'fr' (default), only
  // written when the payload carries it. Absent column (minimal test schema) → no-op.
  const HAS_EMAIL_LANGUAGE = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'emailLanguage'); }
    catch { return false; }
  })();
  function persistEmailLanguage(reservationId, payload) {
    if (!HAS_EMAIL_LANGUAGE || !payload || payload.emailLanguage === undefined) return;
    const value = String(payload.emailLanguage || '').toLowerCase() === 'en' ? 'en' : 'fr';
    database.prepare('UPDATE reservations SET emailLanguage = ? WHERE id = ?').run(value, reservationId);
  }
  // « En fin de séjour » marker (specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 5). Guarded
  // so minimal test schemas without the column simply skip the write.
  const HAS_COMPLEMENT_DEFERRED = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementDeferredToCheckout'); }
    catch { return false; }
  })();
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
  // Human-readable reservation number (specs/reservations/reservation-number-and-search.md §3). Guarded so minimal
  // test schemas without the column simply skip it.
  const HAS_RESERVATION_NUMBER = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'reservationNumber'); }
    catch { return false; }
  })();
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
  // Every write to reservation_options / _custom_options / _resources / _nights goes through this
  // shared store, which `devisModel` uses too (specs/devis/devis-extras-parity-and-price-lock.md §4.1).
  const bookingLines = bookingLinesModel.buildModel(database);
  // specs/resources/resource-hourly-scheduling.md rule 19 — the line's stored sessions the planning would not put on its grid, flagged for the fiche picker (`{ 'date|start|end': 'chained' | 'offGrid' }`).
  const sessionPlacementsOf = (line, reservationId) => {
    if (!Array.isArray(line.sessions) || line.sessions.length === 0) return {};
    const otherUses = require('../../catalogue/models/resourceOtherUsesModel').buildModel(database);
    const settings = otherUses.placementSettings(line.resourceId);
    // Nothing is excluded: the stay's other lines of the resource and its linked outside bookings are uses too, as the save counts them (firstMisplacedSession / postedOn).
    return settings ? sessionPlacement.offGridPlacements(line.sessions, settings, (date) => [
      ...otherUses.occupiedOn({ resourceId: line.resourceId, date }),
      ...otherUses.storedSessions({ reservationId, resourceId: line.resourceId }).filter((s) => String(s.date).slice(0, 10) === date),
    ]) : {};
  };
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
  // specs/linen/bathrobe-stay-option.md §10 — a SAS-origin row of an equipment article holds either the sessions' units (`sasSessionUnits` > 0, NULL = all of its units: what
  // such a row meant before the arrival SAS could sell stay bathrobes) or the STAY's bathrobes (the upsell's row, `sasSessionUnits = 0`). An article of no resource has no session row.
  // The upsell writes and reads the row that is not the sessions'; the sold-options writer the row that is not the stay's.
  const sasRowsOfArticle = (reservationId, optionId) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    return database.prepare(`SELECT rowid AS rid, optionId, ${HAS_RO_SAS_SESSION_UNITS ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options
      WHERE reservationId = ? AND optionId = ? AND COALESCE(sasArrivalOrigin, 0) = 1 ORDER BY rowid`).all(reservationId, optionId)
      .map((row) => ({ ...row, session: row.sasSessionUnits == null ? equipment.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0, stay: row.sasSessionUnits != null && Number(row.sasSessionUnits) === 0 }));
  };
  const sasStayRowOf = (reservationId, optionId) => sasRowsOfArticle(reservationId, optionId).find((row) => !row.session) || null;
  const sasSoldRowOf = (reservationId, optionId) => sasRowsOfArticle(reservationId, optionId).find((row) => !row.stay) || null;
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
  // A custom line keeps its count (specs/sas/arrival-departure-sas.md rule 29); minimal test schemas lack it.
  // Loop t3 T3-3 — a custom line carries its moment and its own discount like an option row (`ro.*`), so the readers of the detail (the arrival SAS
  // recap) judge it the same way. Read when asked: the columns are added by the pricing-lines migration.
  const customLineFacts = () => {
    const columns = new Set(database.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name));
    return ['collectAt', 'discountCents'].filter((name) => columns.has(name)).map((name) => `\n          rco.${name} as ${name},`).join('');
  };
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
  function readEndOfStayOverride(reservationId) {
    if (!HAS_COMPLEMENT_OVERRIDES) return null;
    const row = database.prepare('SELECT endOfStayComplementAmountOverride FROM reservations WHERE id = ?').get(reservationId);
    return row && row.endOfStayComplementAmountOverride != null ? Number(row.endOfStayComplementAmountOverride) : null;
  }

  // Quand la base de référence des extras doit-elle exister ? — specs/sas/mid-stay-extras-to-end-of-stay-complement.md
  // §3.1 rule 3, élargi le 2026-08-22 puis corrigé le 2026-08-24.
  //
  // Elle marquait « le séjour a commencé », par le calendrier. Deux corrections successives :
  //
  // 1. Il manquait le cas qui perd de l'argent : **un complément d'arrivée déjà encaissé est clos**.
  //    Ce qu'on vend après, séjour commencé ou non, ne peut plus y entrer — le moteur le gèle — et
  //    sans base de référence il n'entrait nulle part non plus : une option de 30 € ajoutée sur un
  //    complément encaissé montait le total du séjour sans qu'aucune échéance ne la réclame
  //    (constaté en production le 2026-08-22). L'encaissement ferme donc le bucket.
  // 2. Le calendrier répondait à une AUTRE question que « le client est-il là ? »
  //    (specs/sas/arrival-moment-is-the-check-in.md). Le jour de l'arrivée, avant tout check-in, la base
  //    était déjà posée : une option ajoutée à la main passait donc pour « vendue en cours de séjour »
  //    et partait au complément de fin de séjour. L'arrivée est un acte de l'opérateur — le check-in
  //    ou le SAS d'arrivée —, jamais une date.
  const arrivalExtrasBaselineIsDue = (row) => {
    if (Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return true;
    // Rules 20, 44: « started » is the check-in time having passed, answered by the stay clock. The arrival mark and the
    // arrival SAS no longer route a sale (they only change the display).
    const phase = stayClockModel.create(database).phaseForReservation(row.id, stayClockModel.gestureNow());
    return Boolean(phase && phase.started);
  };

  // Single write point for « the end-of-stay complement + its register »: the detail, the re-summed
  // amount and the notes always move together, so the remainder + register invariant can't drift.
  // Rule 90.2: the departure charges of the detail written are the stay's departure lines, in the same write — created by the departure
  // SAS's commit (`asLines`), kept in step by every other rewrite of a stay that holds them.
  const writeEndOfStayDetail = (reservationId, detailLines, notes, { asLines = false } = {}) => {
    // An OFFERED line (specs/sas/sas-offer-complement-lines.md §3.3) is worth 0 € but must survive every
    // rewrite: it is the trace of the geste commercial and the only way to un-offer it on a re-open.
    // The « Ajustement » line is filtered out here on purpose: it is not a real line, it is recomputed
    // just below from whatever the real ones now weigh.
    const real = keepRealLines(detailLines);
    // specs/sas/adjustable-complement-amounts.md §3.3 rule 20 — every path that rewrites the detail goes
    // through here, so the operator's adjustment is re-applied by all of them: the mid-stay sync of a
    // fiche save, settling or cancelling a note, offering a line, a departure-SAS re-run.
    const { lines, amount } = reconcileEndOfStayLines({ lines: real, override: readEndOfStayOverride(reservationId) });
    const detailJson = lines.length ? JSON.stringify(lines) : null;
    syncDepartureChargeLines(database, reservationId, lines, { create: asLines });
    if (!HAS_MID_STAY_NOTES) {
      database.prepare("UPDATE reservations SET endOfStayComplementAmount = ?, endOfStayComplementDetail = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(amount, detailJson, reservationId);
      return amount;
    }
    database.prepare(`UPDATE reservations SET endOfStayComplementAmount = ?, endOfStayComplementDetail = ?,
                             midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?`)
      .run(amount, detailJson, (notes && notes.length) ? JSON.stringify(notes) : null, reservationId);
    return amount;
  };
  // Resources live in their own pair of tables, absent from the minimal SAS test schemas — guarded so
  // an offer run there simply has no resource line to look at.
  const HAS_RESOURCE_TABLES = (() => {
    try {
      return database.prepare('PRAGMA table_info(reservation_resources)').all().length > 0
        && database.prepare('PRAGMA table_info(resources)').all().length > 0;
    } catch { return false; }
  })();

  // Rule 85 — « Offrir » names ONE line. The first line of an article keeps the ref `{ kind, id }` of every line stored before a second sale
  // existed; a later line of the article is `{ kind, id, lineId }`, and its key in a recap (`option:5:12`) says so.
  const firstLineIds = (table, articleColumn, reservationId) => {
    const first = new Map();
    if (!hasLineId(database, table)) return first;
    for (const row of database.prepare(`SELECT ${articleColumn} AS article, MIN(lineId) AS lineId FROM ${table} WHERE reservationId = ? GROUP BY ${articleColumn}`).all(reservationId)) {
      first.set(Number(row.article), Number(row.lineId));
    }
    return first;
  };
  const lineRefKey = (kind, id, lineId, first) => (lineId == null || first.get(Number(id)) === Number(lineId) ? `${kind}:${Number(id)}` : `${kind}:${Number(id)}:${Number(lineId)}`);
  const refKeyOf = (ref, firstByKind) => lineRefKey(String(ref.kind), ref.id, ref.lineId, firstByKind[String(ref.kind)] || new Map());
  // The recap key of a complement line's ref on this stay (rule 85): a ref without `lineId` names the article's first line.
  const detailRefKeyOf = (reservationId) => {
    const first = { option: firstLineIds('reservation_options', 'optionId', reservationId), resource: firstLineIds('reservation_resources', 'resourceId', reservationId) };
    return (ref) => (ref.kind === 'option' || ref.kind === 'resource' ? refKeyOf(ref, first) : `${ref.kind}:${Number(ref.id)}`);
  };

  // Loop t7 UI7-2 (rule 107 d) — the recap keys of the lines a SAS commit offers that the guest already paid by a note and that were not
  // offered before it: what its 409 OVERPAID names, so « Garder » on the SAS puts exactly those lines back to billed. Read after the
  // refused transaction rolled back (the stored lines are the ones before the commit).
  const LINE_TABLE_OF = { option: ['reservation_options', 'optionId'], resource: ['reservation_resources', 'resourceId'] };
  const paidOfferKeysOf = (reservationId, refs) => {
    if (!Array.isArray(refs) || refs.length === 0) return [];
    const { notesOnKey } = require('../../payments/utils/paidLineJudgment');
    const facts = require('../ports/stayRepository').create(database).lineFacts(reservationId);
    const keyOf = detailRefKeyOf(reservationId);
    const keys = [];
    for (const ref of refs) {
      let line = null;
      if (ref.kind === 'custom') {
        line = database.prepare(`SELECT lineId, offered FROM reservation_custom_options WHERE id = ? AND reservationId = ?${notDepartureCharge(database)}`).get(Number(ref.id), reservationId);
      } else if (LINE_TABLE_OF[ref.kind] && hasLineId(database, LINE_TABLE_OF[ref.kind][0])) {
        const [table, column] = LINE_TABLE_OF[ref.kind];
        line = ref.lineId != null
          ? database.prepare(`SELECT lineId, offered FROM ${table} WHERE reservationId = ? AND ${column} = ? AND lineId = ?`).get(reservationId, Number(ref.id), Number(ref.lineId))
          : database.prepare(`SELECT lineId, offered FROM ${table} WHERE reservationId = ? AND ${column} = ? ORDER BY lineId LIMIT 1`).get(reservationId, Number(ref.id));
      }
      if (!line || Number(line.offered || 0) === 1) continue;
      const factKey = Object.keys(facts).find((k) => facts[k].table === ref.kind && Number(facts[k].lineId) === Number(line.lineId));
      if (factKey && notesOnKey(database, reservationId, factKey) > 0) keys.push(keyOf(ref));
    }
    return keys;
  };
  // Loop t9 A9-4 (reception-role-checkin-only rule 18 b) — the recap keys of the offered paid lines whose money is owed back: what a reception
  // commit's 409 LINE_OWED names (keys only, no amount), so the dialog puts them back to offered and the next « Valider » goes through.
  const ID_COLUMN_OF = { option: ['reservation_options', 'optionId'], resource: ['reservation_resources', 'resourceId'], custom: ['reservation_custom_options', 'id'] };
  const owedOfferKeysOf = (reservationId) => {
    const facts = require('../ports/stayRepository').create(database).lineFacts(reservationId);
    const keyOf = detailRefKeyOf(reservationId);
    const keys = [];
    for (const factKey of Object.keys(require('../../payments/utils/paidLineJudgment').owedBackByKey(database, reservationId))) {
      const fact = facts[factKey];
      if (!fact || !ID_COLUMN_OF[fact.table] || !hasLineId(database, ID_COLUMN_OF[fact.table][0])) continue;
      const [table, column] = ID_COLUMN_OF[fact.table];
      const line = database.prepare(`SELECT ${column} AS id, lineId, offered FROM ${table} WHERE reservationId = ? AND lineId = ?`).get(reservationId, Number(fact.lineId));
      if (!line || Number(line.offered || 0) !== 1) continue;
      keys.push(keyOf(fact.table === 'custom' ? { kind: 'custom', id: Number(line.id) } : { kind: fact.table, id: Number(line.id), lineId: Number(line.lineId) }));
    }
    return keys;
  };
  // A SAS commit's transaction, its OVERPAID refusal naming the paid lines it offered, its LINE_OWED the owed lines to keep offered.
  const runNamingPaidOffers = (tx, reservationId, refs) => {
    try {
      return tx();
    } catch (err) {
      const body = err && err.refusal && err.refusal.body;
      if (body && body.code === 'OVERPAID') body.overpaymentKeys = paidOfferKeysOf(reservationId, refs);
      if (body && body.code === 'LINE_OWED') body.owedKeys = owedOfferKeysOf(reservationId);
      throw err;
    }
  };

  // specs/sas/sas-offer-complement-lines.md §3.3 rule 9 — apply the operator's « Offrir » decisions to the
  // in-complement extras. `refs` is the AUTHORITATIVE offered set (`[{ kind, id }]`): a line named in it
  // is offered, one absent from it is billed — so un-offering works on a re-open. Offering never loses
  // the price (a catalogue row keeps `unitPrice`/`billedUnits`, a custom row keeps `amount`), and
  // `complementAmount` moves by exactly the real price of every line that changed state.
  //
  // `skipSasOrigin` is what keeps the ARRIVAL commit coherent: the lines the SAS itself writes are
  // deleted and re-inserted a few lines below with their own offered flag, so they must not be steered
  // from here. At CHECK-OUT (the recalled arrival complement) every in-complement line is addressable.
  // The read half: which rows the offered set flips, and how far it moves `complementAmount`. Shared by
  // the commit (which then writes) and the arrival preview (which writes nothing) —
  // specs/sas/sas-arrival-total-server-side.md rule 1.
  const planOfferedComplementExtras = (reservationId, refs, { skipSasOrigin = false } = {}) => {
    const none = { delta: 0, writes: [], stored: null };
    if (!Array.isArray(refs)) return none;
    const frozen = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
    if (!frozen || Number(frozen.complementPaid || 0) === 1) return none;
    const writes = [];
    const firstOptions = firstLineIds('reservation_options', 'optionId', reservationId);
    const firstResources = firstLineIds('reservation_resources', 'resourceId', reservationId);
    const wanted = new Set(refs
      .filter((x) => x && x.kind && x.id != null)
      .map((x) => refKeyOf(x, { option: firstOptions, resource: firstResources })));
    let delta = 0;
    const move = (isOffered, want, real) => {
      if (want === isOffered) return false;
      delta = round2(delta + (want ? -real : real));
      return true;
    };

    const sasOriginCol = HAS_RO_SAS_ARRIVAL_ORIGIN ? 'COALESCE(ro.sasArrivalOrigin, 0)' : '0';
    const options = database.prepare(`
      SELECT ${hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : ''}ro.optionId, COALESCE(ro.offered, 0) AS offered, ${sasOriginCol} AS sasArrivalOrigin,
             COALESCE(
               NULLIF(ro.totalPrice, 0),
               NULLIF(round(COALESCE(ro.unitPrice, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2), 0),
               round(COALESCE(o.price, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2)
             ) AS realPrice
        FROM reservation_options ro JOIN options o ON ro.optionId = o.id
       WHERE ro.reservationId = ? AND COALESCE(ro.inComplement, 0) = 1
    `).all(reservationId);
    // Rule 85: each line is repriced on ITS own row (a second sale of the article is another row with its own amount).
    const setOption = database.prepare(`UPDATE reservation_options SET offered = ?, totalPrice = ? WHERE ${hasLineId(database, 'reservation_options') ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}`);
    for (const o of options) {
      if (skipSasOrigin && Number(o.sasArrivalOrigin) === 1) continue;
      const real = round2(o.realPrice);
      const want = wanted.has(lineRefKey('option', o.optionId, o.lineId, firstOptions));
      if (!move(Number(o.offered) === 1, want, real)) continue;
      writes.push(() => setOption.run(want ? 1 : 0, want ? 0 : real, ...(o.lineId != null ? [o.lineId] : [reservationId, o.optionId])));
    }

    const resources = !HAS_RESOURCE_TABLES ? [] : database.prepare(`
      SELECT ${hasLineId(database, 'reservation_resources') ? 'rr.lineId, ' : ''}rr.resourceId, COALESCE(rr.offered, 0) AS offered,
             COALESCE(
               NULLIF(rr.totalPrice, 0),
               NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
               round(COALESCE(rs.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)
             ) AS realPrice
        FROM reservation_resources rr JOIN resources rs ON rr.resourceId = rs.id
       WHERE rr.reservationId = ? AND COALESCE(rr.inComplement, 0) = 1
    `).all(reservationId);
    const setResource = database.prepare(`UPDATE reservation_resources SET offered = ?, totalPrice = ? WHERE ${hasLineId(database, 'reservation_resources') ? 'lineId = ?' : 'reservationId = ? AND resourceId = ?'}`);
    for (const res of resources) {
      const real = round2(res.realPrice);
      const want = wanted.has(lineRefKey('resource', res.resourceId, res.lineId, firstResources));
      if (!move(Number(res.offered) === 1, want, real)) continue;
      writes.push(() => setResource.run(want ? 1 : 0, want ? 0 : real, ...(res.lineId != null ? [res.lineId] : [reservationId, res.resourceId])));
    }

    // A custom line keeps its `amount` whatever happens — the read layer already resolves an offered
    // one to 0 € (`CASE WHEN offered = 1 THEN 0 ELSE amount END`), so the toggle is lossless for free.
    const customs = database.prepare(`
      SELECT id, amount, COALESCE(offered, 0) AS offered, COALESCE(sasArrivalOrigin, 0) AS sasArrivalOrigin
        FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(inComplement, 0) = 1
    `).all(reservationId);
    const setCustom = database.prepare('UPDATE reservation_custom_options SET offered = ? WHERE id = ?');
    for (const c of customs) {
      if (skipSasOrigin && Number(c.sasArrivalOrigin) === 1) continue;
      const real = round2(c.amount);
      const want = wanted.has(`custom:${Number(c.id)}`);
      if (!move(Number(c.offered) === 1, want, real)) continue;
      writes.push(() => setCustom.run(want ? 1 : 0, c.id));
    }

    // specs/platforms/platform-extra-guest-complement.md rule 17 — the added guests are one line, offered through
    // the reservation's own flag (the in-brut part is never touched: the engine masks the arrival part only).
    if (HAS_EXTRA_GUEST_COMPLEMENT) {
      const eg = database.prepare('SELECT extraGuestComplementSurcharge AS real, COALESCE(extraGuestSurchargeOffered, 0) AS offered FROM reservations WHERE id = ?').get(reservationId);
      const real = round2(eg && eg.real);
      if (real > 0 && move(Number(eg.offered) === 1, wanted.has('extraGuests:0'), real)) {
        writes.push(() => database.prepare('UPDATE reservations SET extraGuestSurchargeOffered = ? WHERE id = ?')
          .run(Number(eg.offered) === 1 ? 0 : 1, reservationId));
      }
    }
    return { delta, writes, stored: Number(frozen.complementAmount || 0) };
  };

  const applyOfferedComplementExtras = (reservationId, refs, options = {}) => {
    const { delta, writes, stored } = planOfferedComplementExtras(reservationId, refs, options);
    for (const write of writes) write();
    if (delta === 0) return;
    const next = Math.max(0, round2(stored + delta));
    database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(next, reservationId);
    // Offrir une ligne change la COMPOSITION du complément, pas le montant annoncé : l'ajustement
    // reprend la main, et sa ventilation se recalcule sur les lignes qui restent.
    reapplyComplementOverride(reservationId, next);
  };

  // Client-visibility flag on the options catalog (specs/linen/laundry-bath-mat.md §3 rule 11). Guarded
  // so minimal test schemas without the column degrade to "visible" (the SELECT emits 1).
  const HAS_OPTION_DISPLAY_TO_CLIENT = (() => {
    try { return database.prepare('PRAGMA table_info(options)').all().some((c) => c.name === 'displayToClient'); }
    catch { return false; }
  })();
  const OPTION_DISPLAY_TO_CLIENT_SELECT = HAS_OPTION_DISPLAY_TO_CLIENT
    ? 'o.displayToClient as displayToClient' : '1 as displayToClient';

  // specs/accounting/accounting-books-the-money-collected.md rule 17 — the contribs of paid lines since removed, as the contrib
  // readers below want them. Guarded: a minimal schema has no such column.
  const removedContribsOf = (reservationId) => {
    let raw = null;
    try { raw = database.prepare('SELECT removedLineContribs AS raw FROM reservations WHERE id = ?').get(reservationId)?.raw; } catch { return []; }
    return parseRemovedLineContribs(raw).map((entry) => ({ a: entry.acompteContribTtc, s: entry.soldeContribTtc, bucket: entry.bucket }));
  };
  const removedOf = (removed, bucket, field) => removed.filter((entry) => entry.bucket === bucket).reduce((sum, entry) => sum + Number(entry[field] || 0), 0);

  // What the stay's lines bill: a run's sales and gifts move `finalPrice` by exactly the difference between two readings, so the
  // stored total keeps describing the stored lines (the fiche's stored summary derives the accommodation from it). Null on a
  // minimal schema without the column, which then has nothing to move (arrival-departure-sas.md rule 32).
  const hasTable = (t) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
  const HAS_EXTRA_GUEST_OFFERED = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'extraGuestSurchargeOffered');
  const billedLinesOf = (reservationId) => {
    if (!database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'finalPrice')) return null;
    let t = Number(database.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS t FROM reservation_options WHERE reservationId = ?').get(reservationId).t || 0);
    if (hasTable('reservation_resources')) t += Number(database.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS t FROM reservation_resources WHERE reservationId = ?').get(reservationId).t || 0);
    if (hasTable('reservation_custom_options')) t += Number(database.prepare(`SELECT COALESCE(SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END), 0) AS t FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).get(reservationId).t || 0);
    // The added guests' surcharge is billed like a line: « Offrir » on it (check-in or check-out) takes it out of the total.
    if (HAS_EXTRA_GUEST_COMPLEMENT && HAS_EXTRA_GUEST_OFFERED) t += Number(database.prepare('SELECT CASE WHEN COALESCE(extraGuestSurchargeOffered, 0) = 1 THEN 0 ELSE COALESCE(extraGuestComplementSurcharge, 0) END AS t FROM reservations WHERE id = ?').get(reservationId).t || 0);
    return t;
  };
  const moveFinalPriceBy = (reservationId, before) => {
    if (before == null) return;
    const delta = roundMoneyStrict(billedLinesOf(reservationId) - before);
    if (delta !== 0) database.prepare('UPDATE reservations SET finalPrice = ROUND(COALESCE(finalPrice, 0) + ?, 2) WHERE id = ?').run(delta, reservationId);
  };

  // What the end-of-stay complement already holds, per key, for the lines the check-in routed there.
  const routedByKey = (reservationId) => {
    const detailRow = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
    return new Map(storedMidStayLines(detailRow && detailRow.endOfStayComplementDetail).map((l) => [l.key || extraLineKey(l), Number(l.amount) || 0]));
  };
  // Rule 85: the SAS-written option lines with the key the engine gives them — `opt:<id>` when it is the article's first line, its
  // `lineRef` when it is a later one — so the routing of the end-of-stay detail finds them under the key it was written with.
  const sasOptionRowsOf = (reservationId) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    const rows = database.prepare(`SELECT ${hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : ''}ro.optionId, ro.totalPrice, ro.unitPrice, COALESCE(ro.sasArrivalOrigin, 0) AS sasArrivalOrigin, o.title,
      ${HAS_RO_SAS_SESSION_UNITS ? 'ro.sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options ro LEFT JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ?`).all(reservationId);
    return keyLines('reservation_options', rows).filter(({ row }) => Number(row.sasArrivalOrigin) === 1).map(({ row, key }) => ({
      ...row,
      key,
      session: row.sasSessionUnits == null ? equipment.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0,
      stay: row.sasSessionUnits != null && Number(row.sasSessionUnits) === 0,
    }));
  };
  // The key a run's write gives an article it sells: the SAS line it already has, else the article's first line (the writer takes it over). An article may hold two SAS lines
  // (the stay's bathrobes of the upsell, the sessions' units of the sale): `forUpsell` picks the first, the sale the other.
  const sasKeyOf = (rows, optionId, forUpsell = false) => {
    const own = rows.filter((r) => Number(r.optionId) === Number(optionId));
    const found = own.find((r) => (forUpsell ? !r.session : !r.stay));
    if (found) return found.key;
    return own.length > 0 ? `${extraLineKey({ optionId })}:${forUpsell ? 'stay' : 'sessions'}` : extraLineKey({ optionId });
  };
  const sasStayRowIn = (rows, optionId) => rows.find((r) => Number(r.optionId) === Number(optionId) && !r.session) || null;
  const sasCustomRowsOf = (reservationId) => database.prepare(
    'SELECT description, SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END) AS total FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1 GROUP BY lower(trim(description))',
  ).all(reservationId);
  // What a COLLECTED arrival complement already holds, per SAS-origin line — an option (sale, ménage, linge de toilette) or a
  // custom item (linen piece, a plugin's supplement) (arrival-departure-sas.md rules 34-35): the stored amount of the row, less
  // what an earlier run already routed to the end-of-stay detail for that key. A re-opened check-in that sends the same lines again
  // must bill only what they add beyond it — never the whole line a second time.
  const collectedHoldByKey = (reservationId) => {
    const held = new Map();
    // The collected complement's own entry, stamped at collection, is what it holds per key — it does not move when a re-run
    // lowers or drops the row, so a line put back is never billed a second time. A legacy row without the entry reads the rows.
    let split = null;
    try { split = readComplementPaidSplit(database.prepare('SELECT complementPaidSplit, complementAmount FROM reservations WHERE id = ?').get(reservationId)); } catch { split = null; }
    if (split && Array.isArray(split.lines)) {
      for (const l of split.lines) if (l && l.key) held.set(l.key, round2((held.get(l.key) || 0) + Number(l.cents || 0) / 100));
      return held;
    }
    const routed = routedByKey(reservationId);
    const hold = (key, total) => { if (key) held.set(key, Math.max(0, round2(Number(total || 0) - (routed.get(key) || 0)))); };
    sasOptionRowsOf(reservationId).forEach((r) => hold(r.key, r.totalPrice));
    sasCustomRowsOf(reservationId).forEach((r) => hold(extraLineKey({ isCustom: true, title: r.description }), r.total));
    return held;
  };
  // The SAS-origin lines the stay carries once this run is written, per key: what the run sells (sales), decides on the ménage and
  // the linge de toilette (upsells), and the custom items it sends (replaced as a whole) — the rows it leaves alone stay as they are.
  const sasLinesAfter = (reservationId, { upsells, intents, sales, items }) => {
    const rows = sasOptionRowsOf(reservationId);
    const after = new Map();
    rows.forEach((r) => after.set(r.key, { label: r.title || 'Prestation', unitPrice: round2(r.unitPrice), total: round2(r.totalPrice) }));
    const decisions = SAS_UPSELL_NAMES.map((name) => {
      const offer = upsells[name];
      const label = upsellLabelOf(name, offer);
      const stored = offer && offer.optionId != null ? sasStayRowIn(rows, offer.optionId) : null;
      return { offer, label, outcome: upsellOutcome({ offer, stored, wanted: intents[name].wanted, offered: intents[name].offered }) };
    });
    const upsellKeys = new Set(decisions.filter((d) => d.offer && d.offer.optionId != null).map((d) => sasKeyOf(rows, d.offer.optionId, true)));
    if (sales) {
      [...after.keys()].filter((k) => !upsellKeys.has(k)).forEach((k) => after.delete(k));
      sales.forEach((l) => after.set(sasKeyOf(rows, l.optionId), { label: l.title, unitPrice: round2(l.unitPrice), total: round2(l.totalPrice) }));
    }
    for (const { offer, label, outcome } of decisions) {
      if (!offer || offer.optionId == null) continue;
      const key = sasKeyOf(rows, offer.optionId, true);
      if (outcome.action === 'write') after.set(key, { label, unitPrice: round2(offer.unitPrice), total: outcome.total });
      else if (outcome.action === 'delete') after.delete(key);
    }
    const customs = new Map();
    for (const it of items || []) {
      const key = extraLineKey({ isCustom: true, title: it.label });
      if (!key) continue;
      const total = round2((customs.get(key) ? customs.get(key).total : 0) + (it.offered ? 0 : Number(it.amount) || 0));
      customs.set(key, { label: String(it.label).trim(), unitPrice: total, total });
    }
    customs.forEach((v, k) => after.set(k, v));
    return after;
  };
  // Beyond-hold per key, and what this run ADDS to the end-of-stay complement (the very amount the recap announces): the lines'
  // total less what the collected complement holds, less what the end-of-stay detail already carries for the key.
  const frozenRouting = (reservationId, after) => {
    const held = collectedHoldByKey(reservationId);
    const routed = routedByKey(reservationId);
    const beyond = new Map();
    let added = 0;
    // Rule 36 — a SAS-origin line whose money already sits in the end-of-stay complement and which this run lowers or drops.
    const previous = new Set([
      ...sasOptionRowsOf(reservationId).map((r) => r.key),
      ...sasCustomRowsOf(reservationId).map((r) => extraLineKey({ isCustom: true, title: r.description })),
    ].filter(Boolean));
    let shrinks = false;
    previous.forEach((key) => {
      const line = after.get(key);
      const over = line ? Math.max(0, round2(line.total - (held.get(key) || 0))) : 0;
      if ((routed.get(key) || 0) > over + 0.004) shrinks = true;
    });
    after.forEach((line, key) => {
      const over = Math.max(0, round2(line.total - (held.get(key) || 0)));
      beyond.set(key, over);
      added += Math.max(0, round2(over - (routed.get(key) || 0)));
    });
    return { beyond, added: round2(added), shrinks };
  };

  // The arrival SAS's row writers, shared by the commit and by the plan's rolled-back run (pricing-components.md rule 90.1).
  const writeSoldOptions = (reservationId, lines, upsellOptionIds) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN || !lines) return;
    const keep = new Set(lines.map((l) => Number(l.optionId)));
    const drop = database.prepare('DELETE FROM reservation_options WHERE rowid = ?');
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    for (const row of database.prepare(`SELECT rowid AS rid, optionId, ${HAS_RO_SAS_SESSION_UNITS ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`).all(reservationId)) {
      const id = Number(row.optionId);
      if (keep.has(id)) continue;
      // The upsell's own row (the stay's bathrobes) is its answer to give: only the sessions' units of that article leave with the sale.
      if (!upsellOptionIds.has(id) || (row.sasSessionUnits == null ? equipment.has(id) : Number(row.sasSessionUnits) > 0)) drop.run(row.rid);
    }
    const occColumn = HAS_RO_CARD_OCCURRENCES;
    const perColumn = HAS_RO_CARD_PERSONS;
    const nightsColumn = HAS_RO_CARD_NIGHTS;
    // Update-then-insert, not ON CONFLICT: the article is no longer a key of the line tables (rule 85), so there is no conflict target.
    const unitsColumn = HAS_RO_SAS_SESSION_UNITS;
    const insert = database.prepare(`
      INSERT INTO reservation_options
        (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sasArrivalOrigin${occColumn ? ', cardOccurrences' : ''}${perColumn ? ', cardPersons' : ''}${nightsColumn ? ', cardNights' : ''}${unitsColumn ? ', sasSessionUnits' : ''})
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, 1${occColumn ? ', ?' : ''}${perColumn ? ', ?' : ''}${nightsColumn ? ', ?' : ''}${unitsColumn ? ', ?' : ''})
    `);
    const update = database.prepare(`
      UPDATE reservation_options SET
        quantity = ?, unitPrice = ?, billedUnits = ?, priceType = ?, totalPrice = ?,
        inComplement = 1, sasArrivalOrigin = 1${occColumn ? ', cardOccurrences = ?' : ''}${perColumn ? ', cardPersons = ?' : ''}${nightsColumn ? ', cardNights = ?' : ''}${unitsColumn ? ', sasSessionUnits = ?' : ''}
      WHERE rowid = ?
    `);
    // The row a sale writes is the article's SAS row that is not the upsell's (the stay's bathrobes); it returns that row.
    const upsert = {
      run: (reservationIdParam, optionIdParam, ...rest) => {
        const target = sasSoldRowOf(reservationIdParam, optionIdParam);
        if (target) { update.run(...rest, target.rid); return target.rid; }
        return Number(insert.run(reservationIdParam, optionIdParam, ...rest).lastInsertRowid);
      },
    };
    // Rule 26 — the free units the sale spent stay with its line (`{ freeUnits, amount }`, NULL when none), as the fiche's writer stores them.
    const hasAllowanceUsed = database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'allowanceUsed');
    const storeAllowance = hasAllowanceUsed ? database.prepare('UPDATE reservation_options SET allowanceUsed = ? WHERE rowid = ?') : null;
    for (const l of lines) {
      const params = [reservationId, l.optionId, l.quantity, l.unitPrice, l.billedUnits, l.priceType, l.totalPrice];
      if (occColumn) params.push(l.cardOccurrences && l.cardOccurrences.length ? JSON.stringify(l.cardOccurrences) : null);
      // Only a deliberately reduced (or raised) number of covers is stored; NULL keeps the line
      // following the party (specs/options/card-option-served-persons.md §3.1 rule 4).
      if (perColumn) params.push(l.cardPersons != null ? Number(l.cardPersons) : null);
      if (nightsColumn) params.push(l.cardNights != null ? Number(l.cardNights) : null);
      // What the sessions' sale says of itself: every unit of the row is the sessions' (an article of no resource stores nothing).
      if (unitsColumn) params.push(equipment.has(Number(l.optionId)) ? Number(l.quantity) : null);
      const rid = upsert.run(...params);
      if (storeAllowance) {
        storeAllowance.run(Number(l.freeUnits) > 0 ? JSON.stringify({ freeUnits: Number(l.freeUnits), amount: Number(l.freeUnitsAmount || 0) }) : null, rid);
      }
    }
  };
  // A SAS line numbered because its label was taken (« Bière locale (2) ») is the line of « Bière locale ».
  const sasBaseLabel = (label) => String(label).trim().replace(/ \(\d+\)$/, '');
  // The SAS-origin custom lines (linen pieces, a plugin's supplements), shared by the two branches. A re-run changes the line it
  // already wrote in place (same row, same identity: rule 14, reopen-completed-sas rule 4), appends a new one, and removes only the one
  // the selection no longer holds; a line is matched by the key its plugin gave it, else by its label.
  const rewriteSasCustomItems = (reservationId, items) => {
    const rows = database.prepare(`SELECT id, description${HAS_RCO_SAS_LINE_KEY ? ', sasLineKey' : ''} FROM reservation_custom_options
      WHERE reservationId = ? AND sasArrivalOrigin = 1 ORDER BY sortOrder, id`).all(reservationId);
    // Loop t3 T3-7 — a line is found by its own label first: two items whose labels differ only by a « (n) » of their own (« Drap-housse (140) »,
    // « Drap-housse (160) », operator-editable) are two lines. Only a row this SAS numbered itself (« Bière locale (2) ») is found by its base label.
    // Loop t16 S16-3 c — a label is the line's key as everywhere else (`extraLineKey`: case and spacing aside), so a re-run that changes only
    // the case of an item keeps its row, as the fiche does.
    const labelKey = (label) => String(label).trim().toLowerCase().replace(/\s+/g, ' ');
    const identity = (key, label) => (key ? `key:${key}` : `label:${labelKey(label)}`);
    const held = new Map();
    for (const row of rows) {
      const k = identity(HAS_RCO_SAS_LINE_KEY ? row.sasLineKey : null, row.description);
      if (!held.has(k)) held.set(k, []);
      held.get(k).push(row.id);
    }
    const kept = new Set();
    let sort = Number(database.prepare('SELECT COALESCE(MAX(sortOrder), -1) AS m FROM reservation_custom_options WHERE reservationId = ?').get(reservationId).m) + 1;
    const update = database.prepare(`UPDATE reservation_custom_options SET description = ?, amount = ?, offered = ?, inComplement = 1${HAS_RCO_QUANTITY ? ', quantity = ?' : ''} WHERE id = ?`);
    // A line a plugin bills carries its key (rule 7), so the dialog never takes it for its own.
    const insert = HAS_RCO_SAS_LINE_KEY
      ? database.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, offered, sortOrder, inComplement, sasArrivalOrigin, sasLineKey) VALUES (?, ?, ?, ?, ?, 1, 1, ?)')
      : database.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, offered, sortOrder, inComplement, sasArrivalOrigin) VALUES (?, ?, ?, ?, ?, 1, 1)');
    // The count rides along (« Taie d'oreiller ×2 », rule 29), written apart so the guarded statements above stay valid on a schema without the column.
    const setQuantity = HAS_RCO_QUANTITY ? database.prepare('UPDATE reservation_custom_options SET quantity = ? WHERE id = ?') : null;
    // Rule 94 (loop t2 N-4) — a new SAS line whose label the stay already holds (a sale of the shop, a line of the fiche) is numbered, as a
    // sale's is; a line this SAS wrote keeps the label it was given, so a re-run finds it again.
    const description = new Map(rows.map((row) => [row.id, row.description]));
    const numberedOf = (label) => {
      const base = labelKey(label);
      const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+\\)$`);
      for (const [k, queue] of held) {
        if (k.startsWith('label:') && queue.length && pattern.test(k.slice(6)) && sasBaseLabel(k.slice(6)) === base) return queue.shift();
      }
      return null;
    };
    const plan = items.map((it) => {
      const label = String(it.label).trim();
      const queue = held.get(identity(it.sasLineKey || null, label));
      return { it, label, id: queue && queue.length ? queue.shift() : null };
    });
    for (const step of plan) if (step.id == null && !step.it.sasLineKey) step.id = numberedOf(step.label);
    const keyOfLabel = (text) => extraLineKey({ isCustom: true, description: text });
    const taken = new Set([
      ...database.prepare(`SELECT description FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 0${notDepartureCharge(database)}`)
        .all(reservationId).map((row) => keyOfLabel(row.description)),
      ...plan.filter((step) => step.id != null).map((step) => keyOfLabel(description.get(step.id))),
    ]);
    for (const { it, label, id } of plan) {
      const amount = roundMoneyStrict(it.amount);
      const qty = Math.max(1, Math.round(Number(it.qty) || 1));
      if (id != null) {
        // A row this SAS numbered (« Bière locale (2) ») keeps its number; any other row takes the item's text (a case change included).
        const stored = description.get(id);
        const keeps = stored !== sasBaseLabel(stored) && labelKey(sasBaseLabel(stored)) === labelKey(label) ? stored : label;
        update.run(keeps, amount, it.offered ? 1 : 0, ...(HAS_RCO_QUANTITY ? [qty] : []), id);
        kept.add(id);
      } else {
        const numbered = numberedLabel(label, taken);
        taken.add(keyOfLabel(numbered));
        const inserted = insert.run(reservationId, numbered, amount, it.offered ? 1 : 0, sort, ...(HAS_RCO_SAS_LINE_KEY ? [it.sasLineKey || null] : []));
        if (setQuantity && qty > 1) setQuantity.run(qty, inserted.lastInsertRowid);
        sort += 1;
      }
    }
    for (const row of rows) {
      if (!kept.has(row.id)) database.prepare('DELETE FROM reservation_custom_options WHERE id = ?').run(row.id);
    }
  };
  // specs/sas/sas-upsells-activate-catalogue-option.md §3.1-§3.2 — the ménage and the linge de
  // toilette activate their CATALOGUE option (so the laundry + linen stock finally count them),
  // priced by the engine, routed to the complement, tagged `sasArrivalOrigin` so a re-run may
  // remove them. Tri-state: `undefined` = step not shown → leave the reservation alone. An
  // option the operator sold from the fiche (`sasArrivalOrigin = 0`) is NEVER touched.
  // The sold-options writer is handed the two upsells' option ids, to know which rows it must never remove.
  // specs/sas/sas-offer-complement-lines.md §3.2 rule 8 — « Offrir » is NOT « Non merci »: an
  // offered upsell stays activated (the laundry + the linen stock count it) but is stored at
  // `totalPrice = 0`, so it costs the guest nothing and drops out of the complement.
  const applyUpsell = (reservationId, offer, wanted, offered) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN || wanted === undefined || !offer || !offer.optionId) return;
    if (offer.present && !offer.sasOrigin) return;
    if (wanted) {
      if (offer.totalPrice <= 0) return;
      const upsellTotal = offered ? 0 : offer.totalPrice;
      const upsellOffered = offered ? 1 : 0;
      // The count of the two linen upsells (specs/linen/bathrobe-stay-option.md rules 4-6): the bathrobe is `quantity` units, the bath linen the people it serves
      // (`cardPersons`, NULL = the whole party). A line sold at arrival never follows the party (rule 5), so the follow flag is 0.
      const quantity = Number(offer.quantity) > 0 ? Number(offer.quantity) : 1;
      const typed = [];
      if (HAS_RO_CARD_PERSONS && offer.cardPersons !== undefined) typed.push(['cardPersons', offer.cardPersons]);
      // The upsell's units are the STAY's: the row says none of them belongs to the sessions, and the row the sessions' sale wrote (same article) is left alone.
      if (HAS_RO_SAS_SESSION_UNITS) typed.push(['sasSessionUnits', 0]);
      const extra = typed.map(([column]) => `, ${column} = ?`).join('');
      const target = sasStayRowOf(reservationId, offer.optionId);
      if (target) {
        database.prepare(`
          UPDATE reservation_options SET
            quantity = ?, unitPrice = ?, billedUnits = ?, priceType = ?, totalPrice = ?,
            offered = ?, inComplement = 1, sasArrivalOrigin = 1${extra}
          WHERE rowid = ?
        `).run(quantity, offer.unitPrice, offer.billedUnits, offer.priceType, upsellTotal, upsellOffered, ...typed.map(([, value]) => value), target.rid);
      } else {
        database.prepare(`
          INSERT INTO reservation_options
            (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sasArrivalOrigin${typed.map(([column]) => `, ${column}`).join('')})
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1${typed.map(() => ', ?').join('')})
        `).run(reservationId, offer.optionId, quantity, offer.unitPrice, offer.billedUnits, offer.priceType, upsellTotal, upsellOffered, ...typed.map(([, value]) => value));
      }
    } else if (offer.sasOrigin) {
      const target = sasStayRowOf(reservationId, offer.optionId);
      if (target) database.prepare('DELETE FROM reservation_options WHERE rowid = ?').run(target.rid);
    }
  };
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
  const parseComponents = (raw) => { try { const list = raw ? JSON.parse(raw) : null; return Array.isArray(list) ? list : []; } catch { return []; } };
  const eveningCentsOf = (raw) => parseComponents(raw).filter((c) => c && c.kind === 'evening').reduce((sum, c) => sum + (Number(c.cents) || 0), 0);
  const sessionLineOf = (reservationId, resourceId) => (HAS_RR_COMPONENTS && HAS_RCO_LINE_ID ? database.prepare(`SELECT lineId, quantity, unitPrice, billedUnits,
      totalPrice, offered, COALESCE(inComplement, 0) AS inComplement, settlementRef, components FROM reservation_resources
      WHERE reservationId = ? AND resourceId = ? AND COALESCE(quantity, 0) > 0 ORDER BY lineId LIMIT 1`).get(reservationId, resourceId) || null : null);
  // The resource's line that holds only an evening (no hours, written by the SAS), when the stay has one.
  const eveningLineOf = (reservationId, resourceId) => (HAS_RR_COMPONENTS && HAS_RCO_LINE_ID ? database.prepare(`SELECT lineId, components FROM reservation_resources
      WHERE reservationId = ? AND resourceId = ? AND COALESCE(billedUnits, 0) = 0 AND components LIKE '%"evening"%' ORDER BY lineId DESC LIMIT 1`)
    .get(reservationId, resourceId) || null : null);
  const holdsLegacyLine = (reservationId, sasLineKey) => Boolean(HAS_RCO_SAS_LINE_KEY && database.prepare(
    'SELECT 1 FROM reservation_custom_options WHERE reservationId = ? AND sasLineKey = ?',
  ).get(reservationId, sasLineKey));
  // `open`: the arrival complement is not collected. Returns the items to write as SAS lines and the components to put on a session line.
  const splitComponentItems = (reservationId, items, { open }) => {
    const lines = [];
    const hosted = [];
    for (const item of items) {
      const component = item.component && item.component.kind === 'evening' ? item.component : null;
      if (!component) { lines.push(item); continue; }
      const host = sessionLineOf(reservationId, Number(component.resourceId));
      if (!host || holdsLegacyLine(reservationId, item.sasLineKey)) { if (item.amount > 0) lines.push(item); continue; }
      const hostOpen = open && Number(host.inComplement) === 1 && Number(host.offered || 0) !== 1 && !host.settlementRef;
      if (hostOpen) { hosted.push({ ...item, lineId: Number(host.lineId) }); continue; }
      const beyond = Math.max(0, round2(item.amount - eveningCentsOf(host.components) / 100));
      // Rule 90.3 — on a complement not yet collected the evening beyond the session line is a line of the resource holding only that
      // component (set, never added; gone at 0 €). A collected complement keeps #1032's routing of the SAS line.
      if (open) {
        const own = eveningLineOf(reservationId, Number(component.resourceId));
        if (own || beyond > 0) hosted.push({ ...item, amount: beyond, lineId: own ? Number(own.lineId) : null, eveningOnly: true, resourceId: Number(component.resourceId) });
        continue;
      }
      if (beyond > 0) lines.push({ ...item, amount: beyond });
    }
    return { lines, hosted };
  };
  // The session line's components: its sold hours, the free minutes they netted, the evening of the placed sessions; the total is their sum.
  const writeEveningComponent = (reservationId, { lineId, amount, eveningOnly, resourceId }) => {
    if (eveningOnly) { writeEveningLine(reservationId, { lineId, amount, resourceId }); return; }
    const row = database.prepare('SELECT unitPrice, billedUnits, totalPrice, components FROM reservation_resources WHERE reservationId = ? AND lineId = ?').get(reservationId, lineId);
    if (!row) return;
    const evening = Math.round(Number(amount || 0) * 100);
    const before = eveningCentsOf(row.components);
    if (evening === before) return;
    const net = Math.round(Number(row.totalPrice || 0) * 100) - before;
    const hours = Number(row.billedUnits) || 0;
    const unitPrice = Number(row.unitPrice) || 0;
    const base = Math.round(hours * unitPrice * 100);
    const free = net - base;
    const components = [
      { kind: 'base', hours, unitPrice, cents: base },
      { kind: 'evening', cents: evening },
      { kind: 'free', minutes: unitPrice > 0 ? Math.round((-free / (unitPrice * 100)) * 60) : 0, cents: free },
    ];
    database.prepare('UPDATE reservation_resources SET totalPrice = ?, components = ? WHERE reservationId = ? AND lineId = ?')
      .run((net + evening) / 100, JSON.stringify(components), reservationId, lineId);
  };
  // Rule 90.3 — the line that holds only an evening: no hours, its total its evening component, collected at the arrival; deleted at 0 €.
  const writeEveningLine = (reservationId, { lineId, amount, resourceId }) => {
    const cents = Math.round(Number(amount || 0) * 100);
    if (lineId != null && cents <= 0) {
      database.prepare('DELETE FROM reservation_resources WHERE reservationId = ? AND lineId = ?').run(reservationId, lineId);
      return;
    }
    const components = JSON.stringify([{ kind: 'evening', cents }]);
    if (lineId != null) {
      database.prepare('UPDATE reservation_resources SET totalPrice = ?, components = ? WHERE reservationId = ? AND lineId = ?').run(cents / 100, components, reservationId, lineId);
      return;
    }
    if (cents <= 0) return;
    const has = new Set(database.prepare('PRAGMA table_info(reservation_resources)').all().map((c) => c.name));
    const values = {
      reservationId, resourceId, quantity: 0, unitPrice: 0, billedUnits: 0, priceType: 'per_hour', totalPrice: cents / 100, offered: 0, inComplement: 1, components,
      ...(has.has('source') ? { source: 'sas' } : {}),
      ...(has.has('collectAt') ? { collectAt: 'arrival', collectAtDefault: 'arrival' } : {}),
      ...(has.has('soldAt') ? { soldAt: localTodayIso() } : {}),
    };
    const names = Object.keys(values);
    database.prepare(`INSERT INTO reservation_resources (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => values[n]));
  };
  // Rule 90.1 — the arrival SAS's write on a complement not yet collected: the pre-existing lines' « Offrir », the SAS-origin rows replaced,
  // then the complement the ENGINE gives the stay those rows make (the fiche's save, played and rolled back), the operator's adjustment
  // re-applied. The commit runs it; the plan runs it inside a transaction it rolls back, so the preview and the commit are one computation.
  // A model built on a database the fiche's save does not run on (unit fixtures with partial schemas) has no engine: it keeps the
  // arithmetic the plan hands it (`arithmetic`).
  // Rule 122 (loop t9 S9-1) — the money of the stored complement the engine of today routes to the acompte / solde instead (the same stay
  // sum, split otherwise: e.g. the tourist tax the engine puts in a solde made unpaid again). The commit writes only the arrival complement,
  // so it keeps that money where the stay stores it — the engine's figure plus this gap — and the stay's total never moves. A stored
  // complement the engine's buckets do not explain (another sum) is not carried: the engine's figure stands (rule 90.1).
  const complementRoutedElsewhereCents = (reservationId) => {
    const stored = model.getRow(reservationId);
    if (!stored) return 0;
    let quote;
    try {
      quote = require('../utils/storedReservationQuote').quoteStoredReservation(database, stored);
    } catch {
      return 0;
    }
    if (!quote || quote.error || stored.complementAmountOverride != null) return 0;
    const sum = (r) => toCents(r.depositAmount) + toCents(r.balanceAmount) + toCents(r.complementAmount);
    const gap = toCents(stored.complementAmount) - toCents(quote.complementAmountAuto ?? quote.complementAmount);
    return gap !== 0 && sum(stored) === sum({ ...quote, complementAmount: quote.complementAmountAuto ?? quote.complementAmount }) ? gap : 0;
  };
  const writeArrivalComplement = (reservationId, {
    items, hosted = [], sales, upsells, offeredExtras, intents, arithmetic,
  }) => {
    // Rule 33 of domain-privatization — the engine would price a stay composed by a plugin that is off as a one-property stay: the commit is refused (the plan only shows the arithmetic).
    const unavailable = arrivalComplementEngine ? require('../utils/staySeams').writeRefusal(database, reservationId) : null;
    if (unavailable) {
      throw Object.assign(new Error(unavailable.error), { stayUnavailable: true, refusal: { status: unavailable.status, body: { error: unavailable.code, message: unavailable.error } } });
    }
    // Rule 109 (loop t7 S7-1) — a paid line whose « Offert » the recap unticks is billed again: the note money it had freed comes back the way
    // the fiche's save takes it (obligation closed, credit given back to the plan), in the plan and the commit alike. Engine-backed models only.
    // Rule 118 (loop t8 S8-2) — and a paid line the recap offers frees its note money the way the line API does: credited to what the stay still
    // asks (the solde, the acompte not yet paid) before the paid-line judgment weighs what is left.
    const paidWayBack = arrivalComplementEngine ? require('../../payments/utils/paidLineJudgment').wayBack(database, reservationId, {
      quoteOf: (r) => require('../utils/storedReservationQuote').quoteStoredReservation(database, r),
      billedCents: () => Math.round(Number(billedLinesOf(reservationId) || 0) * 100),
      midStay: (lines) => model.syncMidStayComplement(reservationId, lines),
    }) : null;
    const routedElsewhere = arrivalComplementEngine ? complementRoutedElsewhereCents(reservationId) : 0;
    applyOfferedComplementExtras(reservationId, offeredExtras, { skipSasOrigin: true });
    const upsellOptionIds = upsellIdsOf(upsells);
    rewriteSasCustomItems(reservationId, items);
    hosted.forEach((component) => writeEveningComponent(reservationId, component));
    SAS_UPSELL_NAMES.forEach((name) => applyUpsell(reservationId, upsells[name], intents[name].wanted, intents[name].offered));
    writeSoldOptions(reservationId, sales, upsellOptionIds);
    const engineAfter = arrivalComplementEngine ? round2(Math.max(0, toCents(arrivalComplementEngine(reservationId)) + routedElsewhere) / 100) : arithmetic;
    database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(engineAfter, reservationId);
    reapplyComplementOverride(reservationId, engineAfter);
    if (paidWayBack) paidWayBack.settle();
    const stored = round2(database.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(reservationId).complementAmount);
    return { engineAfter, stored };
  };
  const model = {
    // ── Reads ────────────────────────────────────────────────────────────
    list({ propertyId, clientId, from, to } = {}) {
      let sql = `
        SELECT r.*, c.lastName, c.firstName, c.email, c.phone, p.name as propertyName,
          p.defaultCautionAmount as propertyDefaultCautionAmount,
          COALESCE((SELECT SUM(ro.totalPrice) FROM reservation_options ro WHERE ro.reservationId = r.id), 0)
          + COALESCE((SELECT SUM(CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END) FROM reservation_custom_options rco WHERE rco.reservationId = r.id${notDepartureCharge(database, 'rco')}), 0) as optionsTotal,
          COALESCE((SELECT SUM(rr.totalPrice) FROM reservation_resources rr WHERE rr.reservationId = r.id), 0) as resourcesTotal
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'
      `;
      const params = [];
      if (propertyId) {
        // No platform filter: a stay occupying dates is never hidden, whatever the state of its
        // platform's iCal source (specs/planning/calendar-property-parity.md rule 2).
        sql += ' AND r.propertyId = ?'; params.push(propertyId);
      }
      if (clientId) { sql += ' AND r.clientId = ?'; params.push(clientId); }
      if (from) { sql += ' AND r.endDate >= ?'; params.push(from); }
      if (to) { sql += ' AND r.startDate <= ?'; params.push(to); }
      sql += ' ORDER BY r.startDate';
      // The server's calendar day, not UTC's: between midnight and 2 a.m. in Paris the UTC date is
      // still yesterday (specs/planning/upcoming-reservations-cards.md rule 7).
      const today = localTodayIso();
      return database.prepare(sql).all(...params).map((rawRow) => {
        const composedCaution = cautionDefaultOf(database, rawRow.id);
        const row = composedCaution == null ? rawRow : { ...rawRow, propertyDefaultCautionAmount: composedCaution };
        // optionsTotal/resourcesTotal are only used by the SQL aggregation; they are not part of the
        // response (preserves the former route behavior, which stripped them).
        const { optionsTotal: _o, resourcesTotal: _r, propertyDefaultCautionAmount: _c, ...reservation } = row;
        const payment = computePaymentStatus(row, today);
        return {
          ...reservation,
          // specs/payments/caution-live-from-property.md §3 — live from property until received, then frozen.
          cautionAmount: resolveEffectiveCaution(row),
          customPrice: row.customPrice == null ? '' : Number(row.customPrice),
          clientGrossAmount: row.clientGrossAmount == null ? null : Number(row.clientGrossAmount),
          commissionAmount: deriveCommissionAmount(row),
          // The server's judgement of « over » (calendar-property-parity.md rule 8): the fiche's mini planning tints by it.
          past: stayHasEnded(row, today),
          complementAmount: Number(row.complementAmount || 0),
          complementPaid: Number(row.complementPaid || 0),
          complementPaidDate: row.complementPaidDate || null,
          // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 10 — lets the lists label a
          // deferred complement as collected at check-out (values unchanged).
          complementDeferredToCheckout: Number(row.complementDeferredToCheckout || 0),
          remainingDue: payment.remainingDue,
          paymentComplete: payment.paymentComplete,
        };
      });
    },

    // Live "jump to a reservation" search (specs/reservations/reservation-number-and-search.md §3 rule 8-9).
    // Matches reservations by number, firstName, lastName, "first last", "last first" or email
    // (case-insensitive substring). Result is shaped + capped server-side (fat backend). Blank q → [].
    // Cancelled stays are included and flagged (specs/payments/payment-schedule-and-cancellation.md §3.5
    // rule 26): search is the one path that must still find them — every list view drops them.
    // A duplicate set aside (specs/planning/calendar-property-parity.md rule 22) is found the same way.
    search({ q } = {}) {
      const term = String(q || '').trim().toLowerCase();
      if (!term) return [];
      const like = `%${term}%`;
      const rows = database.prepare(`
        SELECT r.id, r.reservationNumber, r.startDate, r.endDate, r.kind, r.cancelledAt,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        WHERE r.kind IN ('reservation', 'cancelled', 'superseded') AND (
          LOWER(COALESCE(r.reservationNumber, '')) LIKE ?
          OR LOWER(COALESCE(c.firstName, '')) LIKE ?
          OR LOWER(COALESCE(c.lastName, '')) LIKE ?
          OR LOWER(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) LIKE ?
          OR LOWER(COALESCE(c.lastName, '') || ' ' || COALESCE(c.firstName, '')) LIKE ?
          OR LOWER(COALESCE(c.email, '')) LIKE ?
        )
        ORDER BY r.startDate DESC, r.id DESC
        LIMIT 20
      `).all(like, like, like, like, like, like);
      return rows.map((row) => ({
        id: row.id,
        reservationNumber: row.reservationNumber || '',
        clientFullName: `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim(),
        propertyName: row.propertyName || '',
        startDate: row.startDate || '',
        endDate: row.endDate || '',
        cancelled: row.kind === 'cancelled',
        superseded: row.kind === 'superseded',
        cancelledAt: row.cancelledAt || null,
      }));
    },

    // True when another reservation already carries this number (override-collision guard, →400 in
    // the controller). `exceptId` excludes the row being updated.
    isReservationNumberTaken(number, exceptId) {
      const value = String(number || '').trim();
      if (!value) return false;
      // Every row the unique index covers — devis and cancelled stays included — so a number held by
      // one is refused with the French 400, never by the index as a 500
      // (specs/reservations/reservation-number-and-search.md rule 16).
      let sql = 'SELECT 1 FROM reservations WHERE reservationNumber = ?';
      const params = [value];
      if (exceptId) { sql += ' AND id != ?'; params.push(Number(exceptId)); }
      return Boolean(database.prepare(sql).get(...params));
    },

    getOccupiedReservations(propertyId, from, to, excludeReservationId) {
      let sql = `
        SELECT id, startDate, endDate, checkInTime, checkOutTime
        FROM reservations
        WHERE kind = 'reservation'
          AND propertyId = ?
          AND endDate > ?
          AND startDate < ?
      `;
      const params = [propertyId, from, to];
      if (excludeReservationId) { sql += ' AND id != ?'; params.push(excludeReservationId); }
      // specs/reservations/domain-privatization.md rule 9 — what a stay of another property holds here is occupied too.
      const held = heldStays({ propertyId, from, to, excludeIds: [excludeReservationId] })
        .filter((stay) => stay.endDate > from && stay.startDate < to)
        .map(({ id, startDate, endDate, checkInTime, checkOutTime }) => ({ id, startDate, endDate, checkInTime, checkOutTime }));
      return [...database.prepare(sql).all(...params), ...held];
    },

    // Reservations whose check-in time on `todayIso` has been reached (≤ nowHHMM) and whose arrival
    // push hasn't been sent today yet. Drives the per-minute push tick (specs/guest-app/pwa-push-notifications.md
    // §3.3). Default check-in 15:00 when unset, mirroring the rest of the app.
    dueArrivals(todayIso, nowHHMM) {
      return database.prepare(`
        SELECT r.id, r.startDate, COALESCE(r.checkInTime, '15:00') AS checkInTime,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation' AND r.startDate = ?
          AND COALESCE(r.checkInTime, '15:00') <= ?
          AND (r.arrivalNotifiedAt IS NULL OR r.arrivalNotifiedAt != ?)
        ORDER BY checkInTime, r.id
      `).all(todayIso, nowHHMM, todayIso);
    },

    // Symmetric to dueArrivals for check-out. Default check-out 10:00 when unset.
    dueDepartures(todayIso, nowHHMM) {
      return database.prepare(`
        SELECT r.id, r.endDate, COALESCE(r.checkOutTime, '10:00') AS checkOutTime,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation' AND r.endDate = ?
          AND COALESCE(r.checkOutTime, '10:00') <= ?
          AND (r.departureNotifiedAt IS NULL OR r.departureNotifiedAt != ?)
        ORDER BY checkOutTime, r.id
      `).all(todayIso, nowHHMM, todayIso);
    },

    stampArrivalNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET arrivalNotifiedAt = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },
    stampDepartureNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET departureNotifiedAt = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },
    // Breakfast push guard: the last day (YYYY-MM-DD) this reservation's breakfast was notified
    // (specs/sas/sas-breakfast-bread-and-push.md rule 8).
    stampBreakfastNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET breakfastNotifiedDate = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },

    getByIdWithDetails(id) {
      const reservation = database.prepare(`
        SELECT r.*, c.lastName, c.firstName, c.email, c.phone, p.name as propertyName, p.photo as propertyPhoto,
          p.defaultCautionAmount as propertyDefaultCautionAmount,
          -- Capacity of the logement: the ceiling of the « personnes servies » stepper the arrival SAS
          -- shows on a card option (specs/options/card-option-served-persons.md §3.1 rule 3).
          p.maxGuests as propertyMaxGuests
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        -- specs/payments/payment-schedule-and-cancellation.md §3.5 rule 26 — a cancelled stay stays
        -- reachable: its fiche opens read-only so the operator can see what was cancelled and why.
        -- A duplicate set aside (specs/planning/calendar-property-parity.md rule 22) opens read-only too.
        WHERE r.id = ? AND r.kind IN ('reservation', 'cancelled', 'superseded')
      `).get(id);
      if (!reservation) return null;
      const composedCaution = cautionDefaultOf(database, reservation.id);
      if (composedCaution != null) reservation.propertyDefaultCautionAmount = composedCaution;
      if (reservation.kind === 'superseded' && reservation.supersededByReservationId) {
        const keeper = database.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(reservation.supersededByReservationId);
        reservation.supersededByReservationNumber = (keeper && keeper.reservationNumber) || null;
      }
      // specs/payments/caution-live-from-property.md §3: the caution amount is live from the property
      // (defaultCautionAmount) until it is received, then frozen to the collected amount.
      reservation.cautionAmount = resolveEffectiveCaution(reservation);
      // specs/site/site-traffic-analytics.md rule 19 — the ready-to-render origin of a website request.
      Object.assign(reservation, originDisplay(reservation));

      // `ro.*` already brings the new force-item-to-complement fields
      // (inComplement, acompteContribTtc, soldeContribTtc) — no need to enumerate.
      // `autoOptionType` is included so the client can tell apart manual vs auto options on load
      // (auto-options use a separate `autoOptionsInComplement` channel — spec §3.1).
      reservation.options = database.prepare(`
        SELECT ro.*, o.title, o.description, o.priceType as currentPriceType, o.price as currentUnitPrice,
          o.autoOptionType as autoOptionType, ${OPTION_DISPLAY_TO_CLIENT_SELECT},
          COALESCE(o.showsPlanningCard, 0) as lineIsCard, COALESCE(o.isCancellationInsurance, 0) as lineIsInsurance,
          COALESCE(
            NULLIF(ro.totalPrice, 0),
            NULLIF(round(COALESCE(ro.unitPrice, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2), 0),
            round(COALESCE(o.price, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2)
          ) as originalTotalPrice,
          ro.offered as offered
        FROM reservation_options ro
        JOIN options o ON ro.optionId = o.id
        WHERE ro.reservationId = ?
      `).all(id).map(({ lineIsCard, lineIsInsurance, ...line }) => ({
        ...line,
        // specs/options/non-card-option-served-persons.md rule 29 — what the dashboard and the SAS recap print.
        displayCount: displayCountOf(line, reservation, { isCard: Boolean(lineIsCard), isInsurance: Boolean(lineIsInsurance) }),
      }));

      // Option-driven planning cards (specs/options/option-planning-card.md §3.2): the per-reservation
      // selected occurrences are stored as a JSON string — parse them back to an array so the
      // fiche (ExtrasSection) can restore the checklist. Absent column / null → [].
      for (const opt of reservation.options) {
        if (typeof opt.cardOccurrences === 'string' && opt.cardOccurrences.trim()) {
          try { const parsed = JSON.parse(opt.cardOccurrences); opt.cardOccurrences = Array.isArray(parsed) ? parsed : []; }
          catch { opt.cardOccurrences = []; }
        } else {
          opt.cardOccurrences = [];
        }
      }

      const customOptions = database.prepare(`
        SELECT rco.id as customOptionId, rco.description as title, rco.description,
          ${HAS_RCO_QUANTITY ? 'MAX(COALESCE(rco.quantity, 1), 1)' : '1'} as quantity,
          ${HAS_RCO_QUANTITY ? 'ROUND(rco.amount / MAX(COALESCE(rco.quantity, 1), 1), 2)' : 'rco.amount'} as unitPrice,
          ${HAS_RCO_QUANTITY ? 'MAX(COALESCE(rco.quantity, 1), 1)' : '1'} as billedUnits, 'per_stay' as priceType,
          CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END as totalPrice,
          rco.amount as originalTotalPrice,
          COALESCE(rco.offered, 0) as offered,
          COALESCE(rco.inComplement, 0) as inComplement,
          COALESCE(rco.sasArrivalOrigin, 0) as sasArrivalOrigin,
          ${HAS_RCO_SAS_LINE_KEY ? 'rco.sasLineKey' : 'NULL'} as sasLineKey,
          ${HAS_RCO_LINE_ID ? 'rco.lineId' : 'NULL'} as lineId,
          rco.acompteContribTtc as acompteContribTtc,
          rco.soldeContribTtc as soldeContribTtc,${customLineFacts()}
          1 as isCustom
        FROM reservation_custom_options rco
        WHERE rco.reservationId = ?${notDepartureCharge(database, 'rco')}
        ORDER BY rco.sortOrder, rco.id
      `).all(id);
      reservation.options = [...reservation.options, ...customOptions];

      // `rr.*` already brings the new force-item-to-complement fields — see options above.
      reservation.resources = database.prepare(`
        SELECT rr.*, rs.name, rs.note, rs.propertyId, rs.priceType,
          COALESCE(
            NULLIF(rr.totalPrice, 0),
            NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
            round(COALESCE(rs.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)
          ) as originalTotalPrice,
          rr.offered as offered
        FROM reservation_resources rr
        JOIN resources rs ON rr.resourceId = rs.id
        WHERE rr.reservationId = ?
      `).all(id).map((rr) => ({
        ...rr,
        // Hourly-scheduled sessions (specs/resources/resource-hourly-scheduling.md) parsed for the fiche editor.
        sessions: (() => { try { return rr.sessions ? JSON.parse(rr.sessions) : []; } catch { return []; } })(),
      })).map((rr) => ({ ...rr, sessionPlacements: sessionPlacementsOf(rr, id) }));

      // Rule 85 — a later sale of an article is a line of its own: the fiche edits the article's first line and carries the later ones as they are.
      for (const [table, list] of [['reservation_options', reservation.options.filter((x) => !x.isCustom)], ['reservation_resources', reservation.resources]]) {
        for (const { row, first } of keyLines(table, list)) row.laterLine = !first;
      }

      reservation.nights = database.prepare(`
        SELECT date, seasonLabel, pricingMode, price
        FROM reservation_nights
        WHERE reservationId = ?
        ORDER BY date
      `).all(id);

      reservation.customPrice = reservation.customPrice == null ? '' : Number(reservation.customPrice);
      // Manual deposit override (specs/payments/editable-deposit-amount.md): '' when auto, number when frozen —
      // mirrors customPrice so the form field repopulates correctly on load.
      reservation.depositAmountOverride = reservation.depositAmountOverride == null ? '' : Number(reservation.depositAmountOverride);
      reservation.clientGrossAmount = reservation.clientGrossAmount == null ? null : Number(reservation.clientGrossAmount);
      reservation.commissionAmount = deriveCommissionAmount(reservation);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission; '' when unset so the
      // form's text field repopulates correctly on load (mirrors customPrice/depositAmountOverride).
      reservation.platformCommissionAmount = reservation.platformCommissionAmount == null ? '' : Number(reservation.platformCommissionAmount);
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission; '' when unset so the form field repopulates.
      reservation.acompteCommissionAmount = reservation.acompteCommissionAmount == null ? '' : Number(reservation.acompteCommissionAmount);
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation); '' when unset so
      // the form's fields repopulate correctly on load.
      reservation.platformGrossAmount = reservation.platformGrossAmount == null ? '' : Number(reservation.platformGrossAmount);
      reservation.platformPayoutAmount = reservation.platformPayoutAmount == null ? '' : Number(reservation.platformPayoutAmount);
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 2 — '' is not 0 here: it is what says
      // the brut was typed tourist-tax-excluded, and the fiche must be able to tell the two apart.
      reservation.platformTouristTaxAmount = reservation.platformTouristTaxAmount == null ? '' : Number(reservation.platformTouristTaxAmount);
      // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — '' is a statement not typed: no check on the lines.
      reservation.platformOptionsAmount = reservation.platformOptionsAmount == null ? '' : Number(reservation.platformOptionsAmount);
      reservation.complementAmount = Number(reservation.complementAmount || 0);
      reservation.complementPaid = Number(reservation.complementPaid || 0);
      reservation.complementPaidDate = reservation.complementPaidDate || null;
      // specs/sas/adjustable-complement-amounts.md §3.1 — '' when the bucket is on automatic, a number when
      // the operator froze it; mirrors `depositAmountOverride` so the form fields repopulate on load.
      reservation.complementAmountOverride = reservation.complementAmountOverride == null
        ? '' : Number(reservation.complementAmountOverride);
      reservation.endOfStayComplementAmountOverride = reservation.endOfStayComplementAmountOverride == null
        ? '' : Number(reservation.endOfStayComplementAmountOverride);
      // What the end-of-stay complement is worth WITHOUT the adjustment — the « Calcul auto (X €) »
      // hint. Its arrival twin comes from the live quote (`complementAmountAuto`), which the fiche
      // already refreshes on every keystroke.
      reservation.endOfStayComplementAmountAuto = round2(
        parseDetailLines(reservation.endOfStayComplementDetail)
          .filter((l) => !isAdjustmentLine(l))
          .reduce((sum, l) => sum + Number(l.amount || 0), 0),
      );
      const payment = computePaymentStatus(reservation);
      reservation.remainingDue = payment.remainingDue;
      reservation.paymentComplete = payment.paymentComplete;

      // Bed-linen adequacy flag for the planning arrival card (specs/planning/planning-arrival-alerts.md
      // §3 rule 6). Skipped for properties where bed linen is a default-offered option (the
      // operator doesn't manage linen per stay there). Absent while the `linen` plugin is not live
      // (specs/plugins/plugins-phase-2-hosts.md rule 17).
      if (require('../../../plugins/sdk/registry').isLive(LINEN)) {
        const bedLinenProvidedByDefault = Boolean(database.prepare(`
          SELECT 1 FROM property_option_defaults d
          JOIN options o ON o.id = d.optionId
          WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1
          LIMIT 1
        `).get(reservation.propertyId));
        reservation.bedLinenAlert = computeBedLinenAlert({
          reservation,
          options: reservation.options,
          bedLinenProvidedByDefault,
        });
      }
      // specs/tourist-tax/per-platform-tourist-tax-three-way.md — the tourist-tax portion of the complement,
      // computed server-side so the SAS arrival recap can itemise a « Taxe de séjour » line. The tax
      // is in the complement ONLY when it's forced there (touristTaxInComplement = 1) or WE collect it
      // at arrival (case 3 `owner` = the platform does NOT charge the guest). Case 1 (platform collects
      // then reverses it to us) charges it in the BALANCE → NOT in the complement. Direct (balance) and
      // offered platforms (touristTaxTotal = 0) → 0.
      // Same reading as the engine (specs/plugins/plugins-phase-p-productisation.md rule 45): any named
      // channel, counted as direct or not, follows its platform's tax mode.
      const taxPlatform = String(reservation.platform || 'direct').toLowerCase();
      const weCollectAtArrival = isNamedChannel(taxPlatform)
        && Number(reservation.touristTaxTotal || 0) > 0
        && !isPlatformCollectingTouristTax(database, reservation.propertyId, taxPlatform, reservation.touristTaxModeSnapshot);
      // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 15 — a reversing platform's added guests pay
      // their share here; every surface that itemises the complement reads this one figure.
      reservation.touristTaxInComplementAmount = (
        Number(reservation.touristTaxInComplement || 0) === 1 || weCollectAtArrival
      ) ? Number(reservation.touristTaxTotal || 0) : Number(reservation.touristTaxAddedGuestsAmount || 0);
      // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rules 6-7 — the single « complément de fin
      // de séjour » the fiche renders when the operator deferred the arrival complement to check-out.
      // Server-built (amount + detail lines + paid state) so the client only renders it.
      const arrivalDetail = arrivalComplementDetailFromReservation(reservation);
      reservation.checkoutComplement = buildCheckoutComplement(reservation, arrivalDetail);
      // specs/sas/adjustable-complement-amounts.md §3.6 — everything the fiche needs to render the
      // adjustment field: the floor it may not go under (the tourist tax + the accommodation auto-gap,
      // neither of which an adjustment ever touches) and the ventilation the accounting will book,
      // ready to display. Decided here, rendered there.
      const storedAllocation = parseComplementAllocation(reservation.complementAllocation);
      const posteBase = splitComplementByPoste(arrivalDetail.detail, reservation.complementAmount);
      const accommodationShare = storedAllocation ? storedAllocation.accommodation : posteBase.accommodation;
      reservation.complementAdjustment = {
        floor: round2(accommodationShare + posteBase.tax),
        accommodation: accommodationShare,
        tax: posteBase.tax,
        allocation: storedAllocation
          ? [
            { label: 'Hébergement', amount: storedAllocation.accommodation, locked: true },
            { label: 'Prestations', amount: storedAllocation.options },
            { label: 'Activités', amount: storedAllocation.resources },
            {
              label: complementTaxIsAddition(reservation, posteBase.tax) ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour',
              amount: posteBase.tax,
              locked: true,
            },
          ].filter((poste) => poste.amount > 0)
          : null,
      };
      // specs/planning/dashboard-collection-alert.md §4.3 — the day-of-operations « what's left to collect at
      // the door » block the Dashboard rows render. Deliberately NOT in the reception payload: the
      // receptionView whitelist drops it (it carries the acompte/solde states).
      reservation.operationalCollection = buildOperationalCollection(
        reservation,
        reservation.checkoutComplement,
      );
      return reservation;
    },

    getHistoryMeta(id) {
      return database.prepare('SELECT id, createdAt FROM reservations WHERE id = ?').get(id);
    },

    getHistory(id) {
      const rows = database.prepare(`
        SELECT id, eventType, changedFields, createdAt
        FROM reservation_history
        WHERE reservationId = ?
        ORDER BY datetime(createdAt) DESC, id DESC
      `).all(id);
      const names = buildHistoryNameContext(database);
      return rows.map((row) => {
        let changedFields = [];
        try { changedFields = JSON.parse(row.changedFields || '[]'); } catch { changedFields = []; }
        const { changes, derived } = buildHistoryRows(changedFields, names);
        return { id: row.id, eventType: row.eventType, createdAt: row.createdAt, changes, derived };
      });
    },

    getPricingSnapshot(reservationId) {
      return bookingLines.getPricingSnapshot(reservationId);
    },

    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 5 — the option ids the booking already
    // carries. An update uses them to put back an included service the payload dropped, WITHOUT ever
    // adding one the booking never had (specs/reservations/reservation-option-immutability.md rule 3).
    listCarriedOptionIds(reservationId) {
      return database.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?')
        .all(reservationId)
        .map((r) => Number(r.optionId));
    },

    getAuditSnapshotFromDb(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      const options = database.prepare('SELECT optionId, quantity, totalPrice, COALESCE(inComplement, 0) as inComplement FROM reservation_options WHERE reservationId = ?').all(reservationId);
      const customOptions = database.prepare(`SELECT description, amount, offered, COALESCE(inComplement, 0) as inComplement FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)} ORDER BY sortOrder, id`).all(reservationId);
      const resources = database.prepare('SELECT resourceId, quantity, totalPrice, offered, COALESCE(inComplement, 0) as inComplement FROM reservation_resources WHERE reservationId = ?').all(reservationId);
      return {
        propertyId: Number(row.propertyId),
        clientId: Number(row.clientId),
        startDate: row.startDate || null,
        endDate: row.endDate || null,
        adults: Number(row.adults || 0),
        children: Number(row.children || 0),
        teens: Number(row.teens || 0),
        babies: Number(row.babies || 0),
        singleBeds: row.singleBeds === null ? null : Number(row.singleBeds),
        doubleBeds: row.doubleBeds === null ? null : Number(row.doubleBeds),
        babyBeds: row.babyBeds === null ? null : Number(row.babyBeds),
        checkInTime: row.checkInTime || null,
        checkOutTime: row.checkOutTime || null,
        platform: row.platform || null,
        totalPrice: Number(row.totalPrice || 0),
        touristTaxRate: Number(row.touristTaxRate || 0),
        touristTaxTotal: Number(row.touristTaxTotal || 0),
        discountPercent: Number(row.discountPercent || 0),
        discountTarget: ['extras', 'all'].includes(row.discountTarget) ? row.discountTarget : 'nights',
        discountAmountCents: discountAmountCentsOf(row.discountAmountCents),
        stayDiscount: stayDiscountHistoryText(stayDiscountOf(row)),
        customPrice: row.customPrice == null ? null : Number(row.customPrice),
        finalPrice: Number(row.finalPrice || 0),
        depositAmount: Number(row.depositAmount || 0),
        // Same reading as the payload side (disable-deposit-per-reservation rule 11): a 0 € acompte has
        // no deadline, whatever a row stored before rule 10 still holds.
        depositDueDate: round2(row.depositAmount) > 0 ? (row.depositDueDate || null) : null,
        depositAmountOverride: row.depositAmountOverride == null ? null : Number(row.depositAmountOverride),
        // The two adjusted complements the payload side carries: without them the stored value read as « none »
        // and every untouched save of an adjusted stay looked like an operator edit (refused on a past stay).
        complementAmountOverride: row.complementAmountOverride == null ? null : Number(row.complementAmountOverride),
        endOfStayComplementAmountOverride: row.endOfStayComplementAmountOverride == null ? null : Number(row.endOfStayComplementAmountOverride),
        depositPaidDate: row.depositPaidDate || null,
        balanceAmount: Number(row.balanceAmount || 0),
        balanceDueDate: row.balanceDueDate || null,
        balancePaidDate: row.balancePaidDate || null,
        complementAmount: Number(row.complementAmount || 0),
        complementPaid: Number(row.complementPaid || 0),
        complementPaidDate: row.complementPaidDate || null,
        clientGrossAmount: row.clientGrossAmount == null ? null : Number(row.clientGrossAmount),
        notes: row.notes || null,
        cautionAmount: Number(row.cautionAmount || 0),
        cautionReceived: Number(row.cautionReceived || 0),
        cautionReceivedDate: row.cautionReceivedDate || null,
        cautionReturned: Number(row.cautionReturned || 0),
        cautionReturnedDate: row.cautionReturnedDate || null,
        extraGuestSurchargeOffered: Number(row.extraGuestSurchargeOffered || 0),
        // Per-reservation deposit opt-out (specs/payments/disable-deposit-per-reservation.md).
        depositDisabled: Number(row.depositDisabled || 0),
        touristTaxInComplement: Number(row.touristTaxInComplement || 0),
        optionsSignature: getOptionsSignature([
          ...options,
          ...customOptions.map((line, idx) => ({
            optionId: CUSTOM_OPTION_SIGNATURE_BASE + idx,
            quantity: 1,
            totalPrice: Number(line.offered ? 0 : (line.amount || 0)),
            inComplement: Number(line.inComplement || 0),
          })),
        ]),
        resourcesSignature: getResourcesSignature(resources),
      };
    },

    getPropertyBeds(propertyId) {
      return database.prepare('SELECT singleBeds, doubleBeds FROM properties WHERE id = ?').get(propertyId);
    },

    getPropertyCapacity(propertyId) {
      return database.prepare('SELECT singleBeds, doubleBeds, maxGuests, maxBabies FROM properties WHERE id = ?').get(propertyId);
    },

    getPropertyIdOf(reservationId) {
      return database.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(reservationId);
    },

    getForUpdate(reservationId) {
      // Also returns the date/time + occupancy columns so the controller can tell whether an edit
      // actually changed anything the availability / capacity guards protect — see
      // specs/reservations/edit-reservation-blocked-by-overlap.md (don't re-block a finance-only edit on a
      // pre-existing overlap/capacity issue).
      return database.prepare(`
        SELECT propertyId, sourceType, icalSyncLocked, totalPrice, finalPrice, platform,
               startDate, endDate, checkInTime, checkOutTime,
               adults, children, teens, babies, singleBeds, doubleBeds, babyBeds
          FROM reservations WHERE id = ?
      `).get(reservationId);
    },

    // The check-in / check-out times a stay takes when none is given: the property's own defaults
    // (specs/reservations/edit-reservation-blocked-by-overlap.md rule 5, specs/tech/reservations-backend-mvc.md rule 9).
    getPropertyDefaultTimes(propertyId) {
      const row = database.prepare('SELECT defaultCheckIn, defaultCheckOut FROM properties WHERE id = ?').get(Number(propertyId));
      return {
        checkInTime: (row && row.defaultCheckIn) || '15:00',
        checkOutTime: (row && row.defaultCheckOut) || '10:00',
      };
    },

    getForArchiveCheck(reservationId) {
      return database.prepare('SELECT id, endDate, kind FROM reservations WHERE id = ?').get(reservationId);
    },

    // Why a stay may not be deleted (utils/deletionGuard): anything that carries money, on the stay or on
    // a devis converted into it, is accounting history and the cascade would wipe it with the row.
    // The stay and the devis converted into it: the rows whose payment links a delete must deactivate.
    rowIdsToDelete(reservationId) {
      return withConvertedDevis(database, [reservationId]);
    },

    deletionBlocker(reservationId) {
      return carriesMoney(database, [reservationId]) ? MONEY_MESSAGE : cautionBlocker(database, [reservationId]);
    },

    getBasic(reservationId) {
      return database.prepare('SELECT id FROM reservations WHERE id = ?').get(reservationId);
    },

    // Σ of the contribs captured per schedule bucket when it was ticked — what that bucket actually
    // collected (specs/payments/reservation-refunds.md rule 34). `null` for a bucket that captured nothing.
    // Guarded: a minimal schema without the contrib columns captures nothing.
    capturedScheduleContribs(reservationId) {
      const none = { deposit: null, balance: null };
      let row;
      try {
        row = database.prepare(`
          SELECT accommodationAcompteContribTtc AS aa, accommodationSoldeContribTtc AS asol,
                 touristTaxAcompteContribTtc AS ta, touristTaxSoldeContribTtc AS tsol
            FROM reservations WHERE id = ?`).get(reservationId);
      } catch {
        return none;
      }
      if (!row) return none;
      const lines = [];
      for (const table of ['reservation_options', 'reservation_custom_options', 'reservation_resources']) {
        try {
          lines.push(...database.prepare(`SELECT acompteContribTtc AS a, soldeContribTtc AS s FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`).all(reservationId));
        } catch {
          // A minimal schema without this table or its contrib columns.
        }
      }
      // specs/accounting/accounting-books-the-money-collected.md rule 17 — a paid line since removed still holds what it collected.
      lines.push(...removedContribsOf(reservationId));
      const sum = (values) => (values.every((v) => v == null)
        ? null
        : roundMoneyStrict(values.reduce((acc, v) => acc + Number(v || 0), 0)));
      return {
        deposit: sum([row.aa, row.ta, ...lines.map((l) => l.a)]),
        balance: sum([row.asol, row.tsol, ...lines.map((l) => l.s)]),
      };
    },

    // The same captures split by poste (specs/payments/reservation-refunds.md rule 35), so a trop-perçu can be
    // refunded on the poste it came from. `null` for a bucket that captured nothing.
    capturedScheduleContribsByPoste(reservationId) {
      const none = { deposit: null, balance: null };
      let row;
      try {
        row = database.prepare(`
          SELECT accommodationAcompteContribTtc AS aa, accommodationSoldeContribTtc AS asol,
                 touristTaxAcompteContribTtc AS ta, touristTaxSoldeContribTtc AS tsol
            FROM reservations WHERE id = ?`).get(reservationId);
      } catch {
        return none;
      }
      if (!row) return none;
      const lines = { options: [], resources: [] };
      for (const [table, poste] of [['reservation_options', 'options'], ['reservation_custom_options', 'options'], ['reservation_resources', 'resources']]) {
        try {
          lines[poste].push(...database.prepare(`SELECT acompteContribTtc AS a, soldeContribTtc AS s FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`).all(reservationId));
        } catch {
          // A minimal schema without this table or its contrib columns.
        }
      }
      for (const removed of removedContribsOf(reservationId)) lines[removed.bucket === 'resources' ? 'resources' : 'options'].push(removed);
      const sumOf = (list, key) => r2(list.reduce((sum, l) => sum + Number(l[key] || 0), 0));
      const bucket = (accommodation, tax, key) => {
        const values = [accommodation, tax, ...lines.options.map((l) => l[key]), ...lines.resources.map((l) => l[key])];
        if (values.every((v) => v == null)) return null;
        return {
          accommodation: r2(Number(accommodation || 0)),
          touristTax: r2(Number(tax || 0)),
          options: sumOf(lines.options, key),
          resources: sumOf(lines.resources, key),
        };
      };
      return { deposit: bucket(row.aa, row.ta, 'a'), balance: bucket(row.asol, row.tsol, 's') };
    },

    // The just-assigned/overridden number, returned to the client after create/update so the fiche
    // field repopulates. Empty string when the column is absent (minimal schema) or unset.
    getReservationNumber(reservationId) {
      if (!HAS_RESERVATION_NUMBER) return '';
      const row = database.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(reservationId);
      return (row && row.reservationNumber) || '';
    },

    // Dashboard card (specs/planning/dashboard-ical-new-reservations.md): every reservation created during
    // the last 24 hours, whatever its origin — a rolling window, so each one stays exactly 24 h
    // whatever the hour it arrived. Fully shaped server-side, ordered most-recent first.
    listNewReservations() {
      const rows = database.prepare(`
        SELECT r.id AS reservationId, r.startDate, r.endDate, r.createdAt,
               r.sourceType, r.sourcePlatformKey, r.platform, s.name AS sourceName,
               d.id AS siteDevisId,
               c.firstName, c.lastName, p.name AS propertyName
          FROM reservations r
          LEFT JOIN clients c      ON c.id = r.clientId
          LEFT JOIN properties p   ON p.id = r.propertyId
          LEFT JOIN ical_sources s ON s.id = r.sourceIcalSourceId
          LEFT JOIN reservations d ON d.kind = 'devis'
                                  AND d.convertedReservationId = r.id
                                  AND d.requestOrigin = 'public'
         WHERE r.kind = 'reservation'
           AND datetime(r.createdAt) > datetime('now', '-24 hours')
         ORDER BY datetime(r.createdAt) DESC, r.id DESC
      `).all();
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          kind: 'stay',
          key: `reservation:${row.reservationId}`,
          to: `/reservations/${row.reservationId}`,
          reservationId: row.reservationId,
          clientName: clientName || `#${row.reservationId}`,
          propertyName: row.propertyName || '',
          platformLabel: newReservationOriginLabel(row),
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          createdAt: row.createdAt || '',
        };
      });
    },

    // Dashboard « À vérifier » (specs/reservations/reservation-number-and-search.md rule 16): the stays the boot repair
    // numbered — possibly ghosts of a failed creation, still blocking their dates — until the operator
    // has looked at them. Empty on a schema without the stamp.
    listRepairedNumbers() {
      let rows;
      try {
        rows = database.prepare(`
          SELECT r.id AS reservationId, r.reservationNumber, r.startDate, r.endDate, r.numberRepairedAt,
                 c.firstName, c.lastName, p.name AS propertyName
            FROM reservations r
            LEFT JOIN clients c    ON c.id = r.clientId
            LEFT JOIN properties p ON p.id = r.propertyId
           WHERE r.kind = 'reservation' AND r.numberRepairedAt IS NOT NULL
           ORDER BY r.startDate, r.id
        `).all();
      } catch {
        return [];
      }
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          reservationId: row.reservationId,
          reservationNumber: row.reservationNumber || '',
          clientName: clientName || 'Sans client',
          propertyName: row.propertyName || '',
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          repairedAt: row.numberRepairedAt,
        };
      });
    },

    // The operator has checked it: off the card. False when there was nothing to acknowledge.
    acknowledgeRepairedNumber(reservationId) {
      try {
        return database.prepare('UPDATE reservations SET numberRepairedAt = NULL WHERE id = ? AND numberRepairedAt IS NOT NULL')
          .run(reservationId).changes > 0;
      } catch {
        return false;
      }
    },

    // Dashboard alert (specs/site/site-booking-notifications.md §3 rule 5): site-origin devis still
    // pending handling — requestOrigin='public', kind='devis', still draft, not yet converted, and
    // still valid (specs/site/site-booking-notifications.md rule 5a): `validUntil` is inclusive and a
    // missing one counts as expired, as in `isDevisExpired`. Disappears from the alert once the
    // operator changes its status / converts / deletes it, or once it has run out.
    listPendingPublicDevis(today = localTodayIso()) {
      const rows = database.prepare(`
        SELECT r.id, r.devisNumber, r.startDate, r.endDate, r.finalPrice, r.createdAt,
               c.firstName, c.lastName, p.name AS propertyName
          FROM reservations r
          LEFT JOIN clients c    ON c.id = r.clientId
          LEFT JOIN properties p ON p.id = r.propertyId
         WHERE r.kind = 'devis'
           AND r.requestOrigin = 'public'
           AND COALESCE(r.devisStatus, 'draft') = 'draft'
           AND r.convertedReservationId IS NULL
           AND substr(r.validUntil, 1, 10) >= ?
         ORDER BY datetime(r.createdAt) DESC, r.id DESC
      `).all(String(today).slice(0, 10));
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          id: row.id,
          devisNumber: row.devisNumber || '',
          clientName: clientName || `#${row.id}`,
          propertyName: row.propertyName || '',
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          finalPrice: Number(row.finalPrice || 0),
          createdAt: row.createdAt || '',
        };
      });
    },

    // Full reservation row, used by the contrib-capture path (force-item-to-complement.md)
    // to feed `calculateReservationQuote` with the latest persisted state at flip time.
    getRow(reservationId) {
      return database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
    },

    // ── Availability / capacity ──────────────────────────────────────────
    // Authoritative availability check (verbatim from the former route). Returns an error object or null.
    //
    // `options.allowPastDates` (default false) lifts ONLY the "startDate < today" guard. The
    // overlap/conflict/capacity/closure rules below are untouched — they remain correctness
    // checks even when the admin has flipped the past-reservation unlock in Paramètres.
    // See specs/reservations/admin-unlock-past-reservations.md §3.5 + §3.6.
    validateAvailability(propertyId, startDate, endDate, checkInTime, checkOutTime, excludeId, nightBlocks = getNightBlocksFromTimes(checkInTime, checkOutTime), options = {}) {
      // `options.alsoExcludeId`: a stay set aside as a duplicate comes back beside its keeper (calendar-property-parity rule 32); every other stay is still judged.
      const excluded = [excludeId, options.alsoExcludeId].filter(Boolean);
      const property = database.prepare('SELECT cleaningHours FROM properties WHERE id = ?').get(propertyId);
      const cleaning = property ? (property.cleaningHours ?? 3) : 3;

      const today = localTodayIso();
      if (dayPassed(startDate, today) && !options.allowPastDates) {
        return { error: 'Impossible de réserver dans le passé.' };
      }

      const newBLocksPrev = Number(nightBlocks.blocksPreviousNight || 0) === 1;
      const newBlocksNext = Number(nightBlocks.blocksNextNight || 0) === 1;
      const newEffStart = newBLocksPrev ? addIsoDays(startDate, -1) : startDate;
      const newEffEnd = newBlocksNext ? addIsoDays(endDate, 1) : endDate;

      // Bind EARLY_CHECKIN_BLOCK_HOUR and LATE_CHECKOUT_BLOCK_HOUR as parameters rather than
      // interpolating them. Even though they're trusted integer constants today, the previous
      // ${...} form triggered SQL-injection static-analysis warnings every time the file got
      // grep'd, and any future refactor that turned them into user-controlled values would
      // have produced a silent injection. Cleaned up in the 2026-06-01 security audit (M5).
      let overlapSql = `
        SELECT id
        FROM reservations
        WHERE kind = 'reservation'
          AND propertyId = ?
          AND (CASE WHEN CAST(SUBSTR(COALESCE(checkInTime,  '15:00'), 1, 2) AS INTEGER) * 60
                         + CAST(SUBSTR(COALESCE(checkInTime,  '15:00'), 4, 2) AS INTEGER) <= ?
                    THEN date(startDate, '-1 day') ELSE startDate END) < ?
          AND (CASE WHEN CAST(SUBSTR(COALESCE(checkOutTime, '10:00'), 1, 2) AS INTEGER) >= ?
                    THEN date(endDate,   '+1 day') ELSE endDate   END) > ?
      `;
      const overlapParams = [propertyId, EARLY_CHECKIN_BLOCK_HOUR * 60, newEffEnd, LATE_CHECKOUT_BLOCK_HOUR, newEffStart];
      if (excluded.length) { overlapSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; overlapParams.push(...excluded); }
      const strictOverlaps = database.prepare(overlapSql).all(...overlapParams);
      if (strictOverlaps.length > 0) {
        return { error: 'Ce logement est déjà réservé pour ces dates.' };
      }

      // specs/reservations/domain-privatization.md rule 9 — the stays other properties hold here (a privatization) are judged as the property's own.
      const held = heldStays({ propertyId, from: addIsoDays(startDate, -2), to: addIsoDays(endDate, 2), excludeIds: excluded });
      const heldName = (stay) => `${stay.label.charAt(0).toLowerCase()}${stay.label.slice(1)}`;
      const heldRange = (stay) => {
        const blocks = getNightBlocksFromTimes(stay.checkInTime, stay.checkOutTime);
        return {
          start: blocks.blocksPreviousNight ? addIsoDays(stay.startDate, -1) : stay.startDate,
          end: blocks.blocksNextNight ? addIsoDays(stay.endDate, 1) : stay.endDate,
        };
      };
      const heldOverlap = held.find((stay) => heldRange(stay).start < newEffEnd && heldRange(stay).end > newEffStart);
      if (heldOverlap) {
        return { error: `Ce logement est pris par la ${heldName(heldOverlap)} sur ces dates.`, code: 'DATES_UNAVAILABLE' };
      }

      let prevSql = "SELECT checkOutTime FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND endDate = ?";
      const prevParams = [propertyId, startDate];
      if (excluded.length) { prevSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; prevParams.push(...excluded); }
      const prevRes = database.prepare(prevSql).get(...prevParams);
      if (prevRes) {
        const prevCheckOut = timeToHour(prevRes.checkOutTime || '10:00');
        const newCheckIn = timeToHour(checkInTime || '15:00');
        if (newCheckIn < prevCheckOut + cleaning) {
          const availH = String(Math.floor(prevCheckOut + cleaning)).padStart(2, '0');
          const availM = (prevCheckOut + cleaning) % 1 >= 0.5 ? '30' : '00';
          return {
            error: `Arrivée impossible à ${checkInTime || '15:00'}. Le logement n'est disponible qu'à partir de ${availH}:${availM} (départ ${prevRes.checkOutTime || '10:00'} + ${cleaning}h ménage).`,
          };
        }
      }

      const heldPrev = held.find((stay) => stay.occupied && stay.endDate === startDate);
      if (heldPrev) {
        const prevCheckOut = timeToHour(heldPrev.checkOutTime || '10:00');
        const newCheckIn = timeToHour(checkInTime || '15:00');
        if (newCheckIn < prevCheckOut + cleaning) {
          return {
            error: `Arrivée impossible à ${checkInTime || '15:00'} : la ${heldName(heldPrev)} quitte le logement à ${heldPrev.checkOutTime || '10:00'} (+ ${cleaning}h ménage).`,
            code: 'DATES_UNAVAILABLE',
          };
        }
      }

      let nextSql = "SELECT checkInTime FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND startDate = ?";
      const nextParams = [propertyId, endDate];
      if (excluded.length) { nextSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; nextParams.push(...excluded); }
      const nextRes = database.prepare(nextSql).get(...nextParams);
      if (nextRes) {
        const newCheckOut = timeToHour(checkOutTime || '10:00');
        const nextCheckIn = timeToHour(nextRes.checkInTime || '15:00');
        if (newCheckOut + cleaning > nextCheckIn) {
          const maxCheckOut = nextCheckIn - cleaning;
          const maxH = String(Math.floor(maxCheckOut)).padStart(2, '0');
          const maxM = maxCheckOut % 1 >= 0.5 ? '30' : '00';
          return {
            error: `Départ à ${checkOutTime || '10:00'} + ${cleaning}h de ménage empêche l'arrivée du client suivant à ${nextRes.checkInTime || '15:00'}. L'heure de départ maximale est ${maxH}:${maxM}.`,
          };
        }
      }

      const heldNext = held.find((stay) => stay.occupied && stay.startDate === endDate);
      if (heldNext) {
        const newCheckOut = timeToHour(checkOutTime || '10:00');
        const nextCheckIn = timeToHour(heldNext.checkInTime || '15:00');
        if (newCheckOut + cleaning > nextCheckIn) {
          return {
            error: `Départ à ${checkOutTime || '10:00'} + ${cleaning}h de ménage empêche l'arrivée de la ${heldName(heldNext)} à ${heldNext.checkInTime || '15:00'}.`,
            code: 'DATES_UNAVAILABLE',
          };
        }
      }

      const coveringClosure = establishmentClosuresModel.findCoveringClosure(propertyId, newEffStart, newEffEnd);
      if (coveringClosure) {
        return {
          error: `Fermeture en place sur cette période : « ${coveringClosure.label} » du ${formatDateNumeric(coveringClosure.startDate)} au ${formatDateNumeric(coveringClosure.endDate)}.`,
          code: 'CLOSURE_COVERS_DATE',
        };
      }

      return null;
    },

    // Baby-bed availability (verbatim). excludeId optional (PUT).
    getBabyBedAvailability(propertyId, startDate, endDate, excludeId) {
      const allBabyBeds = database.prepare(`
        SELECT * FROM resources
        WHERE lower(name) = lower('Lit bébé') OR lower(name) = lower('Lit bebe')
      `).all();
      // An array: a stay a plugin composes over several properties (domain-privatization rule 30) — the global stock plus the scoped stock of any of them.
      const propertyIdNums = Array.isArray(propertyId) ? propertyId.map(Number) : null;
      const propertyIdNum = propertyId != null && !propertyIdNums ? Number(propertyId) : null;
      // Applicability from the resource_properties pivot (no rows = global). Robust if the table is absent.
      let scopeStmt = null;
      try { scopeStmt = database.prepare('SELECT propertyId FROM resource_properties WHERE resourceId = ?'); } catch { scopeStmt = null; }
      const scopedIdsFor = (id) => {
        if (!scopeStmt) return [];
        try { return scopeStmt.all(id).map((row) => Number(row.propertyId)); } catch { return []; }
      };
      const babyResources = allBabyBeds
        .map((r) => ({ ...r, scopedIds: scopedIdsFor(r.id) }))
        .filter((r) => r.scopedIds.length === 0
          || (propertyIdNums ? r.scopedIds.some((id) => propertyIdNums.includes(id)) : propertyIdNum != null && r.scopedIds.includes(propertyIdNum)));
      const babyTotal = babyResources.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
      const babyHasGlobal = babyResources.some((r) => r.scopedIds.length === 0);
      const babyReserved = peakCotsHeld(database, { startDate, endDate, propertyId: babyHasGlobal ? null : propertyId, excludeId });
      return Math.max(0, Number(babyTotal) - babyReserved);
    },

    getResourceById(resourceId) {
      return database.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId);
    },

    getResourceReservedQuantity(resourceId, startDate, endDate, excludeId) {
      return peakResourceHeld(database, { resourceId, startDate, endDate, excludeId });
    },

    // specs/devis/devis-accept-to-reservation.md rule 10, specs/planning/calendar-property-parity.md rule 31 — the stock a stored row
    // would take by becoming a stay: its cots and its lines that hold stock (hourly ones do not, rule 4 of
    // specs/plugins/plugins-phase-3c-hourly-resources.md). Returns the refusal, or null.
    // `excludeSelf`: the stay `id` already holds its stock on dates it may overlap (a platform moving it), so it never counts against itself.
    heldStockRefusal({ id, propertyId, startDate, endDate, babyBeds, excludeSelf = false }) {
      const excludeId = excludeSelf ? id : null;
      // Domain-privatization rule 30 — a composed stay draws on the stock of every property it occupies, not the lead's alone.
      const composed = id ? require('../utils/staySeams').stockPropertyIdsOf({ id }) : null;
      const cotsLeft = model.getBabyBedAvailability(composed || propertyId, startDate, endDate, excludeId);
      if (Number(babyBeds || 0) > cotsLeft) return cotsRefusal(cotsLeft);
      const lines = database.prepare(`
        SELECT rr.resourceId, rr.quantity, res.name, res.quantity AS stock
        FROM reservation_resources rr JOIN resources res ON res.id = rr.resourceId
        WHERE rr.reservationId = ? AND res.priceType != 'per_hour'
      `).all(id);
      for (const line of lines) {
        const left = Number(line.stock) - model.getResourceReservedQuantity(line.resourceId, startDate, endDate, excludeId);
        if (Number(line.quantity || 0) > left) return resourceRefusal(line.name, left);
      }
      return null;
    },

    // ── Writes ───────────────────────────────────────────────────────────
    addHistoryEntry(reservationId, eventType, changes) {
      database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
        .run(reservationId, eventType, JSON.stringify(changes || []));
    },

    insertReservation(payload, quote, nightBlocks) {
      const { propertyId, clientId, startDate, endDate, adults, children, teens, babies,
        singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, customPrice,
        depositDueDate, balanceDueDate, notes, cautionAmount, extraGuestSurchargeOffered,
        clientGrossAmount, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
        platformTouristTaxAmount,
        depositDisabled, touristTaxInComplement, depositAmountOverride,
        complementAmountOverride, endOfStayComplementAmountOverride } = payload;
      // specs/platforms/normalize-platform-names.md §3.2 rule 9 — `reservations.platform` is normalized
      // to UpperCamelCase here so direct DB queries (`SELECT DISTINCT platform`) yield a
      // case-uniform set. The 'direct' enum stays lowercase (formatPlatformName preserves it).
      const platformNormalized = formatPlatformName(platform) || 'direct';
      // accounting-platform-commission-and-no-deposit.md §3.2 rule 24: `clientGrossAmount`
      // is populated on every reservation now. For platforms = the operator-typed gross;
      // for directs = `finalPrice` (since gross === net trivially). This homogenises the
      // shape so the accounting engine doesn't have to special-case NULLs.
      const platformIsNonDirect = String(platformNormalized).toLowerCase() !== 'direct';
      const grossForPlatform = platformIsNonDirect
        ? (clientGrossAmount != null && clientGrossAmount !== '' ? Number(clientGrossAmount) : null)
        : Number(quote.finalPrice || 0);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), clamped ≥ 0.
      // NULL on direct bookings (no commission). Drives the fiche « net perçu » only; the accounting
      // commission stays derived from `clientGrossAmount`.
      const platformCommissionForStore = platformIsNonDirect
        ? (platformCommissionAmount != null && platformCommissionAmount !== '' ? storedCommission(platformCommissionAmount, quote.platformCommissionAmount) : null)
        : null;
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission (€, ≥ 0, NULL on direct).
      const acompteCommissionForStore = platformIsNonDirect
        ? (acompteCommissionAmount != null && acompteCommissionAmount !== '' ? storedCommission(acompteCommissionAmount, quote.acompteCommissionAmount) : null)
        : null;
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation), ≥ 0, NULL on direct.
      const platformGrossForStore = platformIsNonDirect
        ? (platformGrossAmount != null && platformGrossAmount !== '' ? Math.max(0, Number(platformGrossAmount)) : null)
        : null;
      const platformPayoutForStore = platformIsNonDirect
        ? (platformPayoutAmount != null && platformPayoutAmount !== '' ? Math.max(0, Number(platformPayoutAmount)) : null)
        : null;
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 3 + 18 — the tourist tax the platform
      // withheld (€, ≥ 0, NULL on direct). NULL is meaningful: it says the brut is tax-excluded.
      const platformTouristTaxForStore = platformIsNonDirect
        ? (platformTouristTaxAmount != null && platformTouristTaxAmount !== '' ? Math.max(0, Number(platformTouristTaxAmount)) : null)
        : null;
      const result = database.prepare(`
        INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds,
          checkInTime, checkOutTime,
          platform, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate,
          balanceAmount, balanceDueDate, sourceType, sourcePlatformKey, sourceIcalSourceId, sourceIcalEventUid, icalSyncLocked,
          notes, cautionAmount, extraGuestSurchargeOffered, blocksPreviousNight, blocksNextNight, clientGrossAmount,
          depositDisabled, touristTaxInComplement, depositAmountOverride, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
          platformTouristTaxAmount,
          tariffSnapshot, complementAmount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', NULL, NULL, NULL, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        propertyId, clientId, startDate, endDate, adults || 1, children || 0, teens || 0, babies || 0,
        singleBeds ?? null, doubleBeds ?? null, babyBeds ?? null,
        checkInTime || '15:00', checkOutTime || '10:00',
        platformNormalized, quote.totalPrice, quote.touristTaxRate || 0, quote.touristTaxTotal || 0, quote.discountPercent || 0,
        customPrice !== undefined && customPrice !== null && customPrice !== '' ? Number(customPrice) : null,
        quote.finalPrice,
        quote.depositAmount || 0, storedDepositDueDate(quote, depositDueDate), quote.balanceAmount || 0, quote.balanceDueDate || balanceDueDate || null, capitalizeFirst(notes),
        cautionAmount || 0,
        extraGuestSurchargeOffered ? 1 : 0,
        nightBlocks.blocksPreviousNight,
        nightBlocks.blocksNextNight,
        grossForPlatform,
        depositDisabled ? 1 : 0,
        touristTaxInComplement ? 1 : 0,
        depositAmountOverride === undefined || depositAmountOverride === null || depositAmountOverride === '' ? null : Number(depositAmountOverride),
        platformCommissionForStore,
        acompteCommissionForStore,
        platformGrossForStore,
        platformPayoutForStore,
        platformTouristTaxForStore,
        // specs/pricing/tariff-recipes.md §3.2 rule 12bis — the tariff this reservation is SOLD under.
        // Written once, at creation, and replayed by every later save so a recipe change never
        // re-prices what is already in the database.
        quote.tariffSnapshot ? JSON.stringify(quote.tariffSnapshot) : null,
        // specs/sas/force-item-to-complement.md rule 18 — the arrival complement the engine priced. Left
        // out of this INSERT until the 2026-10-27 review, so a stay created with a line routed to the
        // complement read « Rien à percevoir » at the SAS until its first re-save.
        Number(quote.complementAmount || 0),
      );
      markReadsSaleLines(database, result.lastInsertRowid);
      persistBreakfastTime(result.lastInsertRowid, payload);
      persistDiscountTarget(result.lastInsertRowid, payload);
      persistStayDiscount(result.lastInsertRowid, payload, quote);
      persistExtraGuestComplement(result.lastInsertRowid, quote);
      persistSaleFigures(result.lastInsertRowid, quote);
      persistReservationNumber(result.lastInsertRowid, payload);
      persistStayLines(result.lastInsertRowid, quote);
      persistEmailLanguage(result.lastInsertRowid, payload);
      persistComplementOverrides(result.lastInsertRowid, { complementAmountOverride, endOfStayComplementAmountOverride });
      // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 12 — the base and divisor behind the
      // amount just written, so a line that later freezes can still explain itself.
      writeTouristTaxSnapshot(database, result.lastInsertRowid, quote);
      return result.lastInsertRowid;
    },

    // specs/pricing/tariff-recipes.md §3 rule 62 — the snapshot a save priced with becomes the stored one,
    // so the nights it added and the reprice of a moved arrival carry their season into the next save.
    // The engine already wrote the sold property-level half (tiers verbatim, rule 67) and the sold
    // free-unit grants (rule 66) into it: nothing is merged here.
    refreshTariffSnapshot(reservationId, snapshot) {
      if (!snapshot) return;
      database.prepare('UPDATE reservations SET tariffSnapshot = ? WHERE id = ?').run(JSON.stringify(snapshot), reservationId);
    },

    /**
     * specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 15 — a stay bucket whose paid flag is
     * FLIPPED outside the arrival SAS stops being the SAS's: its ownership marker goes, and so does
     * its caisse-interne flag (a bucket the operator just un-ticked must not keep reading « settled »
     * through the cash flag, and a payment recorded on the fiche is never caisse interne).
     *
     * Called on a real change only: saving the fiche for an unrelated reason must not silently pull
     * a stay collected at the door back into the accounting.
     */
    releaseStayBucket(reservationId, bucket) {
      const marker = bucket === 'deposit' ? 'depositPaidAtArrival' : 'balancePaidAtArrival';
      const cash = bucket === 'deposit' ? 'depositPaidCash' : 'balancePaidCash';
      try {
        database.prepare(`UPDATE reservations SET ${marker} = 0, ${cash} = 0, updatedAt = datetime('now') WHERE id = ?`)
          .run(reservationId);
      } catch {
        // Minimal test schemas without the columns: nothing to release.
      }
      model.releaseArrivalPaymentGroup(reservationId, bucket);
    },

    /**
     * Record the single arrival payment FROM THE FICHE
     * (specs/payments/single-payment-from-the-fiche.md §3.2), without running a single SAS page.
     *
     * That restraint is the feature: re-opening the wizard to record one payment costs eleven pages,
     * several questions whose wrong answer REMOVES a sale, and — measured on 2026-08-31 — the
     * « préparé » flags of the planning cards. Here nothing but the payment columns is touched, so
     * the options, their `cardOccurrences` and the breakfast composition are safe by construction.
     *
     * `mode` is 'card' | 'cash' | 'undo'. The date is the operator's and is validated BEFORE this
     * runs (utils/arrivalPaymentDate) — the transaction never opens on a refused date.
     *
     * @returns {{buckets: string[], total: number, grouped: boolean}}
     */
    settleArrivalBuckets(reservationId, { mode, date } = {}) {
      const run = database.transaction(() => {
        const row = model.getRow(reservationId);
        if (!row) return { buckets: [], total: 0, grouped: false };

        if (mode === 'undo') {
          const group = parseGroup(row.arrivalPaymentGroup);
          if (!group) return { buckets: [], total: 0, grouped: false };
            for (const bucket of group.buckets) {
            if (bucket === 'endOfStayComplement') {
              database.prepare("UPDATE reservations SET endOfStayComplementPaid = 0, endOfStayComplementPaidDate = NULL, endOfStayComplementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
                .run(reservationId);
            } else if (bucket === 'complement') {
              database.prepare("UPDATE reservations SET complementPaid = 0, complementPaidDate = NULL, complementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
                .run(reservationId);
              try {
                database.prepare('UPDATE reservations SET complementPaidAtArrival = 0 WHERE id = ?').run(reservationId);
              } catch { /* no marker column on a minimal schema */ }
            } else {
              const cols = bucket === 'deposit'
                ? ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival']
                : ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'];
              const [paidCol, dateCol, cashCol, markerCol] = cols;
              database.prepare(`UPDATE reservations SET ${paidCol} = 0, ${dateCol} = NULL, ${cashCol} = 0, ${markerCol} = 0, updatedAt = datetime('now') WHERE id = ?`)
                .run(reservationId);
              clearContribsOnUnflip({ db: database, reservationId, bucket });
            }
          }
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = NULL, updatedAt = datetime('now') WHERE id = ?")
            .run(reservationId);
          clearArrivalPaymentAdjustment(database, reservationId);
          return { buckets: group.buckets, total: group.total, grouped: false };
        }

        const cash = mode === 'cash' ? 1 : 0;
        const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row) });
        if (collectible.length === 0) return { buckets: [], total: 0, grouped: false };

        for (const { bucket } of collectible) {
          if (bucket === 'endOfStayComplement') {
            // Scheduled for the door on departure, but this guest paid it on arrival: same columns,
            // same accounting, booked at the date the money actually changed hands.
            database.prepare("UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(date, cash, reservationId);
          } else if (bucket === 'complement') {
            database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(date, cash, reservationId);
            try {
              database.prepare('UPDATE reservations SET complementPaidAtArrival = 1 WHERE id = ?').run(reservationId);
            } catch { /* no marker column on a minimal schema */ }
            // Collecting the arrival complement CLOSES it: what is sold afterwards goes to the
            // end-of-stay complement instead of drifting between échéances (same rule as the fiche's
            // own « Marquer complément payé », specs/sas/mid-stay-extras-to-end-of-stay-complement.md).
            model.captureArrivalExtrasBaseline(reservationId);
            persistComplementDeferred(reservationId, false);
            stampComplementPaidSplit(database, reservationId);
          } else {
            // Best effort, exactly as at check-in: on a booking whose stored solde is the platform's
            // own figure the capture legitimately fails, and losing the payment over an attribution
            // the operator cannot fix would be worse than storing it with NULL contribs.
            model.captureStayContribs(reservationId, bucket);
            const cols = bucket === 'deposit'
              ? ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival']
              : ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'];
            const [paidCol, dateCol, cashCol, markerCol] = cols;
            database.prepare(`UPDATE reservations SET ${paidCol} = 1, ${dateCol} = ?, ${cashCol} = ?, ${markerCol} = 1, updatedAt = datetime('now') WHERE id = ?`)
              .run(date, cash, reservationId);
          }
        }

        const buckets = collectible.map((b) => b.bucket);
        const total = roundMoneyStrict(collectible.reduce((sum, b) => sum + b.amount, 0));
        // A group of one is not a group: a lone bucket settled here is an ordinary payment, and the
        // fiche must not announce a « paiement unique » that groups nothing.
        const json = serialiseGroup({ at: date, cash, total, buckets });
        try {
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(json, reservationId);
        } catch { /* no column on a minimal schema: the settlement above still stands */ }
        return { buckets, total, grouped: Boolean(json) };
      });
      const settled = run();
      if (mode !== 'undo' && settled.buckets.length > 0) retireSettledLinksOf(database);
      return settled;
    },

    /**
     * specs/sas/arrival-sas-rework.md rules 27-28 — the composition the guest entered in Mon séjour, written exactly as the arrival SAS commit does
     * (the hour on the stay AND on the breakfast occurrences, the counts, the bread) and stamped `breakfastComposedAt` so the SAS defaults no longer
     * overwrite it. One per stay: a later order replaces it.
     */
    writeBreakfastComposition(reservationId, {
      time, coffee, tea, chocolate, milk, pastries, cereals, bread, note,
    }) {
      const whole = (v) => Math.max(0, Math.round(Number(v) || 0));
      const half = (v) => Math.max(0, Math.round((Number(v) || 0) * 2) / 2);
      database.transaction(() => {
        persistBreakfastTime(reservationId, { breakfastTime: time });
        database.prepare(`UPDATE reservations SET
            breakfastCoffee = ?, breakfastTea = ?, breakfastChocolate = ?, breakfastMilk = ?,
            breakfastPastries = ?, breakfastCereals = ?, breakfastBread = ?, breakfastNote = ?,
            breakfastComposedAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?`)
          .run(whole(coffee), whole(tea), whole(chocolate), whole(milk), whole(pastries), whole(cereals), half(bread), (note && String(note).trim()) || null, reservationId);
      })();
    },

    /**
     * specs/sas/arrival-sas-rework.md rule 38 — « Reçue » / « Pas de caution » from the home, the same writes as the SAS caution page: the live property
     * caution is frozen into the stay at receipt, a waiver only while no caution is held. → true when the marker moved.
     */
    settleCaution(reservationId, { received = false, waived = false } = {}) {
      const before = model.getRow(reservationId);
      const moved = model.settleCautionMark(reservationId, { received, waived });
      if (moved) model.traceSettledMarks(reservationId, before);
      return moved;
    },

    settleCautionMark(reservationId, { received = false, waived = false } = {}) {
      const today = localTodayIso();
      if (received) {
        // Composed-stay-guest-lifecycle rule 7 — a composed stay freezes the sum of its properties' cautions, not the lead's.
        return database.prepare("UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = COALESCE(cautionReceivedDate, ?), cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
          .run(today, cautionDefaultOf(database, reservationId), reservationId).changes > 0;
      }
      if (waived) {
        return database.prepare("UPDATE reservations SET cautionWaived = 1, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0 AND COALESCE(cautionWaived, 0) = 0")
          .run(reservationId).changes > 0;
      }
      return false;
    },

    /**
     * specs/sas/arrival-sas-rework.md rules 32, 38 — the arrival complement alone collected (« CB / Chèque », « Liquide », or the guest's card link): the
     * complement bucket of `settleArrivalBuckets`, without the acompte, the solde or the end-of-stay complement that one settles with it.
     * → true when the complement was flipped now, false when there was nothing to collect.
     */
    // `door`: the arrival SAS collected it at the desk (a re-open may take it back). An online payment or the home's « En attente » action is no
    // SAS gesture: the marker is cleared, like a complement flipped from the fiche (review 2026-12-04, defer-arrival-complement-to-checkout rule 21).
    settleArrivalComplement(reservationId, { mode, date, door = false } = {}) {
      const before = model.getRow(reservationId);
      const run = database.transaction(() => {
        const row = model.getRow(reservationId);
        if (!row || Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return false;
        if (!(round2(row.complementAmount) > 0)) return false;
        const cash = mode === 'cash' ? 1 : 0;
        database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(date, cash, reservationId);
        try {
          database.prepare('UPDATE reservations SET complementPaidAtArrival = ? WHERE id = ?').run(door ? 1 : 0, reservationId);
        } catch { /* no marker column on a minimal schema */ }
        model.captureArrivalExtrasBaseline(reservationId);
        persistComplementDeferred(reservationId, false);
        stampComplementPaidSplit(database, reservationId);
        return true;
      });
      const flipped = run();
      if (flipped) {
        retireSettledLinksOf(database);
        model.traceSettledMarks(reservationId, before);
      }
      return flipped;
    },

    // specs/sas/arrival-sas-rework.md rule 38 — the home's and the note link's marks leave the fiche's history line (ledger rule 76).
    traceSettledMarks(reservationId, before) {
      const after = model.getRow(reservationId);
      const entries = paymentMarkEntries(before, after);
      if (before && after && Number(before.cautionWaived || 0) !== 1 && Number(after.cautionWaived || 0) === 1) {
        entries.push({ field: 'cautionWaived', label: 'Caution', from: 'À recevoir', to: 'Sans caution' });
      }
      if (entries.length > 0) model.addHistoryEntry(reservationId, 'update', entries);
    },

    /**
     * The complement's twin of `releaseStayBucket` (specs/payments/single-payment-at-check-in.md rules 8-9):
     * a complement flipped from the fiche is no longer the SAS's, so its ownership marker goes and
     * any single payment that named it is dissolved. Guarded — a minimal test schema has neither
     * column, and there is then nothing to release.
     */
    /**
     * specs/payments/single-payment-from-the-fiche.md rule 2bis — the end-of-stay complement is now groupable,
     * so flipping it from the fiche must dissolve the group like every other bucket does.
     */
    releaseEndOfStayBucket(reservationId) {
      model.releaseArrivalPaymentGroup(reservationId, 'endOfStayComplement');
    },

    /**
     * specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — la fiche vient de basculer le
     * complément de fin de séjour : ce n'est donc plus le SAS départ qui possède cet encaissement, et
     * il n'aura plus le droit de le défaire.
     */
    clearEndOfStayDepartureMarker(reservationId) {
      markEndOfStayPaidAtDeparture(database, reservationId, 0);
    },

    releaseComplementBucket(reservationId) {
      try {
        database.prepare("UPDATE reservations SET complementPaidAtArrival = 0, updatedAt = datetime('now') WHERE id = ?")
          .run(reservationId);
      } catch {
        // No marker column here: nothing to release.
      }
      model.releaseArrivalPaymentGroup(reservationId, 'complement');
    },

    /**
     * specs/payments/single-payment-at-check-in.md §3.2 rule 8 — a bucket that stops being settled takes the
     * whole group down with it. The group says « these buckets were ONE collection »; once one of
     * them is no longer collected, that sentence is false, and the fiche must stop showing a payment
     * that no longer exists. All-or-nothing by construction, so there is nothing to shrink.
     */
    releaseArrivalPaymentGroup(reservationId, bucket) {
      try {
        const row = database.prepare('SELECT arrivalPaymentGroup FROM reservations WHERE id = ?').get(reservationId);
        if (!row || !groupCovers(row.arrivalPaymentGroup, bucket)) return;
        const dissolved = parseGroup(row.arrivalPaymentGroup);
        database.prepare("UPDATE reservations SET arrivalPaymentGroup = NULL, updatedAt = datetime('now') WHERE id = ?")
          .run(reservationId);
        // rule 8bis — dire ce qui vient de disparaître, et à cause de quelle échéance.
        traceGroupDissolved(database, reservationId, dissolved, bucket);
        // specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — the réduction dies with the payment
        // it was granted on. Left behind, it would keep lowering `comptaCollected` and the total du
        // séjour of a collection that no longer exists.
        clearArrivalPaymentAdjustment(database, reservationId);
      } catch {
        // Minimal test schemas without the column: no group to release.
      }
    },

    /**
     * specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest actually handed over.
     *
     * `target` is the operator's amount; the réduction and the pourboire are DERIVED from it against
     * the buckets the group settled, and the réduction is clamped to the accommodation before being
     * stored (rule 16). Storing the derived pair rather than the target is what lets every reader —
     * the fiche, `comptaCollected`, the journal — apply it without re-deriving anything.
     *
     * `null` clears the adjustment. Returns the resolution, or `null` when there is no group to
     * adjust (a payment must exist before it can have been made for less).
     */
    setArrivalPaymentAdjustment(reservationId, { target } = {}) {
      const run = database.transaction(() => {
        const reservation = model.getByIdWithDetails(reservationId);
        if (!reservation) return null;
        const group = parseGroup(reservation.arrivalPaymentGroup);
        if (!group) return null;
        const detail = buildArrivalPaymentDetail(reservation, {
          buckets: group.buckets,
          complementDetail: group.buckets.includes('complement')
            ? arrivalComplementDetailFromReservation(reservation, { includeOffered: true })
            : null,
        });
        const resolved = resolveArrivalPaymentAdjustment({
          bucketsTotal: detail.bucketsTotal,
          accommodation: detail.accommodation,
          target,
        });
        database.prepare(`UPDATE reservations SET arrivalPaymentReduction = ?, arrivalPaymentTip = ?,
                          updatedAt = datetime('now') WHERE id = ?`)
          .run(resolved.reduction || null, resolved.tip || null, reservationId);
        // The group records what the guest handed over, so its total follows the adjustment. A total
        // of 0 € (everything given away) is the one case left alone: `buildGroup` refuses a group
        // worth nothing, and rewriting it would DELETE the payment instead of adjusting it. The fiche
        // computes its total live from the lines, so nothing is lost by keeping the stored one.
        if (resolved.total > 0) {
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(serialiseGroup({ ...group, total: resolved.total }), reservationId);
        }
        return resolved;
      });
      return run();
    },

    // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — the options of the platform's statement, NULL when not typed
    // and on a direct stay. Written by the save right after the row, in the same transaction.
    storePlatformOptionsAmount(reservationId, amount) {
      const row = database.prepare('SELECT platform FROM reservations WHERE id = ?').get(reservationId);
      const platformIsNonDirect = row && String(formatPlatformName(row.platform) || 'direct').toLowerCase() !== 'direct';
      const value = platformIsNonDirect && amount != null && amount !== '' && Number.isFinite(Number(amount))
        ? Math.max(0, roundMoneyStrict(Number(amount))) : null;
      database.prepare('UPDATE reservations SET platformOptionsAmount = ? WHERE id = ?').run(value, reservationId);
    },

    updateReservation(reservationId, payload, quote, nightBlocks, nextIcalSyncLocked, { keepPricing = false, stayPinned = false } = {}) {
      const { propertyId, clientId, startDate, endDate, adults, children, teens, babies,
        singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, customPrice,
        depositDueDate, depositPaid, depositPaidDate, balanceDueDate, balancePaid, balancePaidDate, notes,
        cautionAmount, cautionReceived, cautionReceivedDate, cautionReturned, cautionReturnedDate,
        extraGuestSurchargeOffered, clientGrossAmount, platformCommissionAmount, acompteCommissionAmount, platformGrossAmount, platformPayoutAmount,
        platformTouristTaxAmount,
        complementPaid, complementPaidDate,
        depositDisabled, touristTaxInComplement, depositAmountOverride,
        complementAmountOverride, endOfStayComplementAmountOverride } = payload;
      // specs/platforms/normalize-platform-names.md §3.2 rule 9 — same canonicalization as insertReservation.
      const platformNormalized = formatPlatformName(platform) || 'direct';
      const platformIsNonDirect = String(platformNormalized).toLowerCase() !== 'direct';
      // specs/accounting/accounting-books-the-money-collected.md rule 4, reading of 2026-11-05 (audit R22-1 of the reservations
      // slice) — no client sends this retired field and the export still books a legacy stay from it: a save that does not
      // carry a number keeps what the platform stay stored. What a direct stay stored is its own total, not a gross.
      const storedGross = database.prepare('SELECT platform, clientGrossAmount FROM reservations WHERE id = ?').get(reservationId);
      const storedGrossOfPlatform = storedGross && String(storedGross.platform || 'direct').toLowerCase() !== 'direct' ? storedGross.clientGrossAmount : null;
      const grossForPlatform = platformIsNonDirect
        ? (clientGrossAmount != null && clientGrossAmount !== '' ? Number(clientGrossAmount) : storedGrossOfPlatform)
        : Number(quote.finalPrice || 0);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), clamped ≥ 0; NULL on direct.
      const platformCommissionForStore = platformIsNonDirect
        ? (platformCommissionAmount != null && platformCommissionAmount !== '' ? storedCommission(platformCommissionAmount, quote.platformCommissionAmount) : null)
        : null;
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission (€, ≥ 0, NULL on direct).
      const acompteCommissionForStore = platformIsNonDirect
        ? (acompteCommissionAmount != null && acompteCommissionAmount !== '' ? storedCommission(acompteCommissionAmount, quote.acompteCommissionAmount) : null)
        : null;
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation), ≥ 0, NULL on direct.
      const platformGrossForStore = platformIsNonDirect
        ? (platformGrossAmount != null && platformGrossAmount !== '' ? Math.max(0, Number(platformGrossAmount)) : null)
        : null;
      const platformPayoutForStore = platformIsNonDirect
        ? (platformPayoutAmount != null && platformPayoutAmount !== '' ? Math.max(0, Number(platformPayoutAmount)) : null)
        : null;
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 3 + 18 — the tourist tax the platform
      // withheld (€, ≥ 0, NULL on direct, which is also what a switch to direct writes back).
      const platformTouristTaxForStore = platformIsNonDirect
        ? (platformTouristTaxAmount != null && platformTouristTaxAmount !== '' ? Math.max(0, Number(platformTouristTaxAmount)) : null)
        : null;
      // Rule 15 — read the stay flags BEFORE they are overwritten, so the SAS ownership markers are
      // released on a real flip and only on a real flip.
      const beforeStay = database.prepare('SELECT depositPaid, balancePaid, complementPaid, platformGrossAmount, platformPayoutAmount, platformTouristTaxAmount, platformCommissionAmount, touristTaxTotal FROM reservations WHERE id = ?').get(reservationId) || {};
      database.prepare(`
        UPDATE reservations SET propertyId=?, clientId=?, startDate=?, endDate=?, adults=?, children=?, teens=?, babies=?,
          singleBeds=?, doubleBeds=?, babyBeds=?,
          checkInTime=?, checkOutTime=?,
          platform=?, totalPrice=?, touristTaxRate=?, touristTaxTotal=?, discountPercent=?, customPrice=?, finalPrice=?, depositAmount=?, depositDueDate=?,
          depositPaid=?, depositPaidDate=?, balanceAmount=?, balanceDueDate=?, balancePaid=?, balancePaidDate=?,
          complementAmount=?, complementPaid=?, complementPaidDate=?, notes=?,
          cautionAmount=?, cautionReceived=?, cautionReceivedDate=?, cautionReturned=?, cautionReturnedDate=?, extraGuestSurchargeOffered=?, icalSyncLocked=?,
          blocksPreviousNight=?, blocksNextNight=?, clientGrossAmount=?,
          depositDisabled=?, touristTaxInComplement=?, depositAmountOverride=?, platformCommissionAmount=?,
          acompteCommissionAmount=?, platformGrossAmount=?, platformPayoutAmount=?,
          platformTouristTaxAmount=?,
          updatedAt=datetime('now')
        WHERE id=?
      `).run(
        propertyId, clientId, startDate, endDate, adults || 1, children || 0, teens || 0, babies || 0,
        singleBeds ?? null, doubleBeds ?? null, babyBeds ?? null,
        checkInTime || '15:00', checkOutTime || '10:00',
        platformNormalized, quote.totalPrice, quote.touristTaxRate || 0, quote.touristTaxTotal || 0, quote.discountPercent || 0,
        customPrice !== undefined && customPrice !== null && customPrice !== '' ? Number(customPrice) : null,
        quote.finalPrice,
        quote.depositAmount || 0, storedDepositDueDate(quote, depositDueDate),
        depositPaid ? 1 : 0, depositPaid ? (depositPaidDate || null) : null,
        quote.balanceAmount || 0, quote.balanceDueDate || balanceDueDate || null,
        balancePaid ? 1 : 0, balancePaid ? (balancePaidDate || null) : null,
        Number(quote.complementAmount || 0), complementPaid ? 1 : 0, complementPaid ? (complementPaidDate || null) : null,
        capitalizeFirst(notes),
        cautionAmount || 0, cautionReceived ? 1 : 0, cautionReceivedDate || null,
        cautionReturned ? 1 : 0, cautionReturnedDate || null, extraGuestSurchargeOffered ? 1 : 0, nextIcalSyncLocked,
        nightBlocks.blocksPreviousNight, nightBlocks.blocksNextNight, grossForPlatform,
        depositDisabled ? 1 : 0,
        touristTaxInComplement ? 1 : 0,
        depositAmountOverride === undefined || depositAmountOverride === null || depositAmountOverride === '' ? null : Number(depositAmountOverride),
        platformCommissionForStore,
        acompteCommissionForStore,
        platformGrossForStore,
        platformPayoutForStore,
        platformTouristTaxForStore,
        reservationId,
      );
      // specs/platforms/ical-date-change-auto-approval.md rule 12 — a platform amount saved with a new value closes the stay's « Montants à mettre à jour ».
      const sameAmount = (before, after) => (before == null ? null : Number(before)) === (after == null ? null : Number(after));
      if (!sameAmount(beforeStay.platformGrossAmount, platformGrossForStore) || !sameAmount(beforeStay.platformPayoutAmount, platformPayoutForStore)
        || !sameAmount(beforeStay.platformTouristTaxAmount, platformTouristTaxForStore) || !sameAmount(beforeStay.platformCommissionAmount, platformCommissionForStore)) {
        require('../../calendar/models/icalDateDriftModel').closeAmountsEntry(database, reservationId);
      }
      persistBreakfastTime(reservationId, payload);
      persistDiscountTarget(reservationId, payload);
      // `stayPinned` (specs/pricing/pricing-components.md rule 30): a sale writes its lines and the money they move; the stay's own records stay as stored.
      // The stay discount is a stay figure the gesture moves (devis-discount-line §10 rule 7): its amount, its shares and « Hébergement » follow the quote
      // whenever the stay has (or had) one, even under `stayPinned`.
      const writesStay = !keepPricing && !stayPinned;
      const writesDiscount = writesStay || (!keepPricing && Boolean(quote && quote.stayDiscount || hadStayDiscount(reservationId)));
      persistStayDiscount(reservationId, payload, writesDiscount ? quote : null);
      if (writesStay) persistExtraGuestComplement(reservationId, quote, { complementPaid: Boolean(complementPaid) });
      if (writesStay) persistSaleFigures(reservationId, quote);
      persistReservationNumber(reservationId, payload);
      if (writesDiscount) persistStayLines(reservationId, quote, { journal: true });
      persistEmailLanguage(reservationId, payload);
      persistComplementOverrides(reservationId, { complementAmountOverride, endOfStayComplementAmountOverride });
      // Rule 12 — written AFTER the payment flags above, so a save that collects the instalment
      // carrying the tax stamps the freeze in the same breath.
      if (writesStay) writeTouristTaxSnapshot(database, reservationId, quote);
      if (Number(beforeStay.depositPaid || 0) !== (depositPaid ? 1 : 0)) model.releaseStayBucket(reservationId, 'deposit');
      if (Number(beforeStay.balancePaid || 0) !== (balancePaid ? 1 : 0)) model.releaseStayBucket(reservationId, 'balance');
      // Same ownership release for the complement (specs/payments/single-payment-at-check-in.md rules 8-9):
      // a full fiche save that flips it dissolves the single payment that named it.
      if (Number(beforeStay.complementPaid || 0) !== (complementPaid ? 1 : 0)) model.releaseComplementBucket(reservationId);
      if (Number(beforeStay.complementPaid || 0) !== 1 && complementPaid) stampComplementPaidSplit(database, reservationId);
      // Rule 19 (D-L2-12) — a tax that fell, or the entry that carried the fall gone, is settled the day of the save (idempotent).
      // A tax that rose is settled once the end-of-stay complement that may carry it is synced (the controller's save, right after).
      if (writesStay) settleTaxFall(database, reservationId, { rises: false });
    },

    // `inComplement` is carried on every write, authoritative as resolved by the pricing engine
    // (specs/sas/force-extras-complement-on-platform.md §3): the engine applies the platform default
    // for unflagged lines AND honours an explicit operator override, so the model trusts the value
    // verbatim — no second-guessing here. `acompteContribTtc`/`soldeContribTtc` are owned by the
    // payment-flip code path (`updatePayment` → `captureContribsOnFlip`); regular saves preserve
    // them by passing through the values the engine returned. Lines in Complément (`inComplement = 1`)
    // always get NULL contribs — they live 100 % in the Complément entry, never in Acompte/Solde.
    // The four line tables are written by ONE module, shared with `devisModel`
    // (specs/devis/devis-extras-parity-and-price-lock.md §4.1): a devis and a reservation store their lines in
    // the same children, so a new column must land on both sides at once or not at all.
    replaceOptions(reservationId, optionLines) {
      bookingLines.replaceOptions(reservationId, optionLines);
    },

    insertOptions(reservationId, optionLines, sasOriginIds = []) {
      bookingLines.insertOptions(reservationId, optionLines, sasOriginIds);
    },

    // The stored custom lines as { id, description, lineId }: what a text-only save compares the posted names to (`lineId` null on a schema
    // without it).
    customOptionTexts(reservationId) {
      return database.prepare(`SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId)
        .map((row) => ({ id: row.id, description: row.description, lineId: row.lineId ?? null }));
    },

    // A text-only save: the new names, nothing else on the lines moves (ids and amounts stay).
    renameCustomOptions(reservationId, renames) {
      const rename = database.prepare('UPDATE reservation_custom_options SET description = ? WHERE id = ? AND reservationId = ?');
      for (const { id, to } of renames) rename.run(to, id, reservationId);
    },

    deleteCustomOptions(reservationId) {
      return bookingLines.deleteCustomOptions(reservationId);
    },

    sasOriginCustomLabels(reservationId) {
      return bookingLines.sasOriginCustomLabels(reservationId);
    },

    insertCustomOptions(reservationId, optionLines, sasOriginLabels = [], carried = []) {
      bookingLines.insertCustomOptions(reservationId, optionLines, sasOriginLabels, carried);
    },

    replaceNights(reservationId, nightlyBreakdown) {
      bookingLines.replaceNights(reservationId, nightlyBreakdown);
    },

    insertNights(reservationId, nightlyBreakdown) {
      bookingLines.insertNights(reservationId, nightlyBreakdown);
    },

    deleteResources(reservationId, postedLines) {
      return bookingLines.deleteResources(reservationId, postedLines);
    },

    insertResourceLine(reservationId, rr, unitPrice, qty, priceType, carried = null) {
      bookingLines.insertResourceLine(reservationId, rr, unitPrice, qty, priceType, carried);
    },

    updatePaymentField(sql, ...params) {
      database.prepare(sql).run(...params);
      // Rule 74 — the id is the last parameter of every payment statement; the allocations follow the write.
      const id = params[params.length - 1];
      if (/^\s*UPDATE\s+reservations\b/i.test(sql) && Number.isInteger(Number(id))) syncAllocations(database, id);
    },

    remove(reservationId) {
      database.prepare('DELETE FROM reservations WHERE id = ?').run(reservationId);
    },

    // The delete the controller runs AFTER its provider awaits: the kind and the money are judged again,
    // synchronously, in the same transaction as the DELETE — the payment poll may have marked a link paid
    // while the links were being deactivated. Returns `{ ok }`, `{ gone }`, `{ kind }` or `{ blocker }`.
    removeGuarded(reservationId) {
      return database.transaction(() => {
        const row = database.prepare('SELECT kind FROM reservations WHERE id = ?').get(Number(reservationId));
        if (!row) return { gone: true };
        if (row.kind !== 'reservation') return { kind: row.kind };
        if (carriesMoney(database, [reservationId])) return { blocker: MONEY_MESSAGE };
        const caution = cautionBlocker(database, [reservationId]);
        if (caution) return { blocker: caution };
        database.prepare('DELETE FROM reservations WHERE id = ?').run(Number(reservationId));
        return { ok: true };
      })();
    },

    // ── Payment deadlines & cancellation (specs/payments/payment-schedule-and-cancellation.md) ──────────
    // Everything the deadline card could possibly be about: a reservation with an unpaid acompte or
    // solde — platform bookings included since specs/platforms/platform-payout-due-date.md, whose payout
    // deadline falls AFTER the stay. The state itself is decided by utils/paymentDeadlines (pure) —
    // this read only narrows the set.
    //
    // The 60-day floor is a coarse pre-filter, not the visibility rule: the real windows (30 days
    // after the departure for an own channel, 30 days after the payout deadline for a platform) are
    // applied in the pure layer, which is the only place that knows a row's channel and its driving
    // échéance (rule 21). It used to be 30 days here, which would have cut a platform row down to
    // nine days of visibility.
    listPaymentDeadlineCandidates(today) {
      return database.prepare(`
        SELECT r.id, r.reservationNumber, r.platform, r.startDate, r.endDate, r.finalPrice,
               r.depositAmount, r.depositPaid, r.depositDueDate,
               r.balanceAmount, r.balancePaid, r.balanceDueDate, r.platformCommissionAmount, r.platformPenaltyAmount,
               r.paymentAlertSnoozedUntil,
               c.firstName, c.lastName, c.email,
               p.name AS propertyName, p.cancelAfterBalanceDueDays,
               -- Has the guest ever actually been ASKED for this money? (rule 15) The pure layer needs
               -- it to tell « à demander » from « en retard », and to refuse to propose a cancellation
               -- over a solde nobody ever claimed (rule 12bis).
               -- A reminder sent by hand asks too: it is the request of an instance without online
               -- payment (specs/plugins/plugins-phase-3a-online-payment.md rule 25).
               -- The quote e-mail of a website request carries the same link (specs/emails/site-quote-email.md rule 14d): once it
               -- left with an acompte or full link minted for the stay, that request has been made. Conversion creates a new
               -- row and leaves the devis' log and links on the devis, so the stay is the reservation and its devis.
               (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('deposit_request', 'deposit_reminder')
                          AND l.status = 'sent')
                OR (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                             WHERE (l.reservationId = r.id OR l.reservationId IN (SELECT d.id FROM reservations d WHERE d.convertedReservationId = r.id))
                               AND t.stableKey = 'site_quote' AND l.status = 'sent')
                    AND EXISTS (SELECT 1 FROM payment_links pl
                                 WHERE (pl.reservationId = r.id OR pl.reservationId IN (SELECT d.id FROM reservations d WHERE d.convertedReservationId = r.id))
                                   AND pl.type IN ('deposit', 'full')))) AS depositRequestSent,
               EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('balance_request', 'balance_reminder')
                          AND l.status = 'sent') AS balanceRequestSent
          FROM reservations r
          JOIN clients c ON c.id = r.clientId
          JOIN properties p ON p.id = r.propertyId
         WHERE r.kind = 'reservation'
           AND (
             -- Money outstanding on an échéance.
             (r.endDate >= date(@today, '-60 days')
              AND ((r.depositAmount > 0 AND r.depositPaid = 0)
                OR (r.balanceAmount > 0 AND r.balancePaid = 0)))
             -- specs/platforms/platform-payout-due-date.md §3.2bis — a platform booking carrying NO figures at
             -- all. The clause above cannot see it (every amount is 0), which is exactly why an
             -- import whose price was never entered went unnoticed for good. No date floor here: an
             -- amount missing from the books does not become acceptable by ageing (rule 29).
             OR (COALESCE(r.finalPrice, 0) = 0
                 AND COALESCE(r.depositAmount, 0) = 0
                 AND COALESCE(r.balanceAmount, 0) = 0
                 AND is_direct_channel(r.platform) = 0)
           )
         ORDER BY r.startDate, r.id
      `).all({ today });
    },

    // The booking channel alone — all the dunning guard needs to know before sending anything
    // (specs/platforms/platform-payout-due-date.md rule 20). Returns null when the reservation is gone.
    getPlatform(reservationId) {
      const row = database.prepare('SELECT platform FROM reservations WHERE id = ?').get(Number(reservationId));
      return row ? row.platform : null;
    },

    // Hide one reservation's deadline row until `until`. The échéances themselves never move: the
    // emails, the PDF and the cancellation date keep the dates the guest was promised (rule 18).
    snoozePaymentAlert(reservationId, until) {
      database.prepare("UPDATE reservations SET paymentAlertSnoozedUntil = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(until, Number(reservationId));
    },

    // The snapshot the cancellation needs: the reservation plus the client and property names that
    // the indemnity card freezes. Accepts an already-cancelled row so the controller can answer 409
    // rather than 404 on a double click.
    getForCancellation(reservationId) {
      return database.prepare(`
        SELECT r.*, c.firstName, c.lastName, c.email, p.name AS propertyName
          FROM reservations r
          JOIN clients c ON c.id = r.clientId
          JOIN properties p ON p.id = r.propertyId
         WHERE r.id = ? AND r.kind IN ('reservation', 'cancelled')
      `).get(Number(reservationId));
    },

    // The acompte's per-bucket contributions — the very shares accounting credited when it was
    // cashed, so the requalification avoir can mirror that entry line for line. NULL when the
    // reservation predates the contrib capture: the caller then books a single line.
    depositContribBuckets(reservationId) {
      const id = Number(reservationId);
      const row = database.prepare(`
        SELECT accommodationAcompteContribTtc AS accommodation, touristTaxAcompteContribTtc AS tax
          FROM reservations WHERE id = ?
      `).get(id);
      if (!row || row.accommodation == null) return null;
      const sumOf = (table) => Number(database.prepare(
        `SELECT COALESCE(SUM(acompteContribTtc), 0) AS total FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`,
      ).get(id).total || 0);
      const removed = removedContribsOf(id);
      return {
        // Same reclass as the deposit entry: a legacy acompte that physically collected a share of
        // the tourist tax keeps it inside its accommodation bucket (accountingModel §deposit).
        accommodation: round2(Number(row.accommodation || 0) + Number(row.tax || 0)),
        options: round2(sumOf('reservation_options') + sumOf('reservation_custom_options') + removedOf(removed, 'options', 'a')),
        resources: round2(sumOf('reservation_resources') + removedOf(removed, 'resources', 'a')),
      };
    },

    // What the paid solde collected per bucket, from its contribs (the balance entry's own shares: the tax share an
    // older acompte captured rides on the solde's tax, out of its accommodation). NULL without them.
    soldeContribBuckets(reservationId) {
      const id = Number(reservationId);
      const row = database.prepare(`
        SELECT accommodationSoldeContribTtc AS accommodation, touristTaxSoldeContribTtc AS tax, touristTaxAcompteContribTtc AS acompteTax
          FROM reservations WHERE id = ?
      `).get(id);
      if (!row || row.accommodation == null) return null;
      const sumOf = (table) => Number(database.prepare(
        `SELECT COALESCE(SUM(soldeContribTtc), 0) AS total FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`,
      ).get(id).total || 0);
      const removed = removedContribsOf(id);
      return {
        accommodation: Math.max(0, round2(Number(row.accommodation || 0) - Number(row.acompteTax || 0))),
        options: round2(sumOf('reservation_options') + sumOf('reservation_custom_options') + removedOf(removed, 'options', 's')),
        resources: round2(sumOf('reservation_resources') + removedOf(removed, 'resources', 's')),
        touristTax: round2(Number(row.tax || 0) + Number(row.acompteTax || 0)),
      };
    },

    // The cancellation write itself: `kind` leaves 'reservation', which is what frees the dates
    // everywhere at once (every operational query filters on it). Amounts, échéances and paid flags
    // are left exactly as they were — they are history now, and accounting still reads them.
    markCancelled(reservationId, { reason = '', cancelledBy = null, cancelledAt = null } = {}) {
      database.prepare(`
        UPDATE reservations
           SET kind = 'cancelled',
               cancelledAt = COALESCE(?, datetime('now')),
               cancellationReason = ?,
               cancelledBy = ?,
               paymentAlertSnoozedUntil = NULL,
               updatedAt = datetime('now')
         WHERE id = ? AND kind = 'reservation'
      `).run(cancelledAt, String(reason || ''), cancelledBy == null ? null : Number(cancelledBy), Number(reservationId));
    },

    // specs/planning/calendar-property-parity.md rule 22 — undo of the boot migration that set a stay aside as the
    // copy of another (utils/supersededDuplicates.js): the stay is a plain reservation again. The caller
    // checks availability first. Returns whether a row moved.
    restoreSuperseded(reservationId) {
      return database.prepare(`
        UPDATE reservations
           SET kind = 'reservation', supersededAt = NULL, supersededByReservationId = NULL, supersededReason = NULL,
               updatedAt = datetime('now')
         WHERE id = ? AND kind = 'superseded'
      `).run(Number(reservationId)).changes > 0;
    },

    // ── Arrival / Departure SAS (specs/sas/arrival-departure-sas.md §4.1) ──────────────
    // The two catalogue options the ARRIVAL SAS can sell (specs/sas/sas-upsells-activate-catalogue-option.md
    // §3.1): « Ménage » and « Linge de toilette ». Resolves, for each, the option id, the engine price
    // for THIS reservation (per-property override → the Articles head, on the option's own priceType)
    // and whether the reservation already carries it — distinguishing a row the SAS itself added
    // (`sasOrigin`, removable by re-running the SAS) from one the operator sold on the fiche.
    // Single source of truth for the SAS payload, the commit and the tests.
    // `counts` is what the SAS typed (`{ bathLinen: people served, bathrobe: units }`): absent, the count a line this SAS wrote holds, else the default (specs/linen/bathrobe-stay-option.md rules 4, 6).
    getSasUpsellOptions(reservationId, counts = {}) {
      const res = database.prepare(`
        SELECT id, propertyId, adults, teens, children,
               ${HAS_PROPERTY_MAX_GUESTS ? '(SELECT COALESCE(p.maxGuests, 0) FROM properties p WHERE p.id = reservations.propertyId)' : '0'} AS maxGuests,
               (SELECT COUNT(*) FROM reservation_nights rn WHERE rn.reservationId = reservations.id) AS nights
          FROM reservations WHERE id = ?
      `).get(reservationId);
      const empty = { optionId: null, unitPrice: 0, priceType: null, billedUnits: 0, totalPrice: 0, persons: 0, present: false, sasOrigin: false };
      if (!res) return { cleaning: { ...empty }, bathLinen: { ...empty }, bathrobe: { ...empty } };

      const persons = (Number(res.adults) || 0) + (Number(res.teens) || 0) + (Number(res.children) || 0);
      const nights = Number(res.nights) || 0;
      const linked = database.prepare(
        `SELECT optionId, quantity, ${HAS_RO_CARD_PERSONS ? 'cardPersons' : 'NULL AS cardPersons'}, ${HAS_RO_SAS_ARRIVAL_ORIGIN ? 'COALESCE(sasArrivalOrigin, 0)' : '0'} AS sasArrivalOrigin,
          ${HAS_RO_SAS_SESSION_UNITS ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options WHERE reservationId = ?`,
      ).all(reservationId);
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      // The sessions' units the arrival SAS sold are not on the fiche: they never hide the upsell, and are not its row.
      const soldForSessions = (row) => Number(row.sasArrivalOrigin) === 1 && (row.sasSessionUnits == null ? equipmentArticles.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0);
      const capacity = Math.max(persons, Number(res.maxGuests) || 0);
      const wholeCount = (value) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(1, Math.min(capacity, Math.floor(Number(value)))));

      const resolve = (autoOptionType) => {
        const opt = database.prepare('SELECT id, title, price, priceType FROM options WHERE autoOptionType = ? LIMIT 1').get(autoOptionType);
        if (!opt) return { ...empty, persons };
        const override = catalogue.optionPriceOverride(opt.id, res.propertyId);
        const unitPrice = roundMoneyStrict(override ? Number(override.price) : Number(opt.price || 0));
        const priceType = opt.priceType || 'per_stay';
        const rows = linked.filter((l) => Number(l.optionId) === Number(opt.id) && !soldForSessions(l));
        const own = rows.find((row) => Number(row.sasArrivalOrigin) === 1);
        const base = {
          optionId: opt.id,
          title: opt.title,
          unitPrice,
          priceType,
          present: rows.length > 0,
          sasOrigin: Boolean(own),
        };
        if (autoOptionType === 'bathroom_linen') {
          // The people served (default: the party, children included); a typed count equal to it is stored NULL and follows the party.
          const stored = own && own.cardPersons != null ? Number(own.cardPersons) : null;
          // Only a per-person bath linen has a count; priced otherwise it has none (maxCount 0 hides the field).
          const counted = priceType === 'per_person';
          const served = counted ? (wholeCount(counts.bathLinen) ?? wholeCount(stored) ?? persons) : persons;
          const { billedUnits, totalPrice } = priceCatalogueUpsell(opt, { unitPrice, persons: served, nights });
          return {
            ...base, billedUnits, totalPrice, persons: served, defaultCount: counted ? persons : 0, maxCount: counted ? capacity : 0, count: served, cardPersons: served === persons ? null : served,
          };
        }
        if (autoOptionType === 'bathrobe') {
          // Rule 9 — offerable when linked to the stay's property and not archived; a row this SAS wrote stays, so it can be undone.
          const offerable = database.prepare('SELECT 1 FROM options o JOIN property_options po ON po.optionId = o.id WHERE o.id = ? AND po.propertyId = ? AND o.archivedAt IS NULL').get(opt.id, res.propertyId);
          if (!own && !offerable) return { ...empty, persons };
          // Adults + teens, at least one; units of the article, `quantity` (the stay's own part, never the sessions' units).
          const byDefault = Math.max(1, (Number(res.adults) || 0) + (Number(res.teens) || 0));
          const count = wholeCount(counts.bathrobe) ?? wholeCount(own ? own.quantity : null) ?? byDefault;
          // The fiche's row holds the stay's bathrobes plus the units its sessions manage: only what it holds beyond the sessions' units hides the offer (rule 9, 7bis).
          const managed = require('../utils/sessionEquipment').managedByArticle(database, reservationId).get(Number(opt.id)) || 0;
          const ficheUnits = rows.filter((row) => Number(row.sasArrivalOrigin) !== 1).reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
          return {
            ...base, present: Boolean(own) || ficheUnits > managed, billedUnits: count, totalPrice: roundMoneyStrict(unitPrice * count), persons, defaultCount: byDefault, maxCount: capacity, count, quantity: count,
          };
        }
        const { billedUnits, totalPrice } = priceCatalogueUpsell(opt, { unitPrice, persons, nights });
        return { ...base, billedUnits, totalPrice, persons };
      };
      return { cleaning: resolve('cleaning'), bathLinen: resolve('bathroom_linen'), bathrobe: resolve('bathrobe') };
    },

    // The custom lines a previous arrival SAS wrote (the billed linen elements). Feeds the SAS history
    // snapshot (specs/sas/arrival-departure-sas.md §3.7).
    listSasArrivalCustomLines(reservationId) {
      // `offered` rides along so the history says « Taie d'oreiller ×2 (offert) » rather than showing
      // the price of a line the guest was never charged (specs/sas/sas-offer-complement-lines.md §3.5).
      return database.prepare('SELECT id, description, amount, COALESCE(offered, 0) AS offered FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1 ORDER BY sortOrder, id')
        .all(reservationId);
    },

    // The catalogue prestations the arrival SAS sold (petit déjeuner, restauration) — title, billed
    // units and amount for the history snapshot (specs/sas/sas-breakfast-and-catering-upsell.md §3.5).
    // The ménage and the linge de toilette carry their own history field, so they are excluded here.
    listSasArrivalOptionLines(reservationId) {
      if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
      const upsells = model.getSasUpsellOptions(reservationId);
      const excluded = upsellIdsOf(upsells);
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      return database.prepare(`
        SELECT ro.optionId AS optionId, o.title AS label, ro.billedUnits AS qty, ro.totalPrice AS amount,
               ro.quantity AS moments${HAS_RO_CARD_PERSONS ? ', ro.cardPersons AS cardPersons' : ', NULL AS cardPersons'}, ${HAS_RO_SAS_SESSION_UNITS ? 'ro.sasSessionUnits' : 'NULL AS sasSessionUnits'}
          FROM reservation_options ro JOIN options o ON o.id = ro.optionId
         WHERE ro.reservationId = ? AND COALESCE(ro.sasArrivalOrigin, 0) = 1
         ORDER BY o.title
      `).all(reservationId)
        // The upsells have their own history field; the sessions' units sold at arrival of the same article are a sale like any other.
        .filter((row) => !excluded.has(Number(row.optionId)) || (row.sasSessionUnits == null ? equipmentArticles.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0))
        .map(({ sasSessionUnits, ...row }) => row)
        // « 1 moment × 2 pers. servies » — a reduced number of covers is a decision worth reading back
        // in the history (specs/options/card-option-served-persons.md §3.3 rule 15).
        .map(({ moments, cardPersons, ...row }) => (Number(cardPersons) > 0
          ? { ...row, detail: `${Number(moments) || 1} × ${Number(cardPersons)} pers. servies` }
          : row));
    },

    // « Is the cleaning already sold on this reservation? » — single source of truth for both SAS
    // ends (specs/sas/defer-arrival-complement-to-checkout.md §3.1 rule 1): a booked cleaning option, a
    // « Ménage » line added by the arrival SAS (custom option, no tag → matched by name), or a
    // property offering cleaning as a default. When true the guest is not responsible for the
    // end-of-stay cleaning: the arrival ménage page is hidden AND the departure one never bills.
    isCleaningSoldForReservation(reservationId) {
      const booked = database.prepare(`
        SELECT o.title AS title, o.autoOptionType AS autoOptionType
        FROM reservation_options ro JOIN options o ON ro.optionId = o.id
        WHERE ro.reservationId = ?
      `).all(reservationId);
      if (booked.some(isCleaningOption)) return true;
      const customs = database.prepare(`SELECT description AS title FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId);
      if (customs.some(isCleaningOption)) return true;
      const row = database.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      try {
        return Boolean(database.prepare(`
          SELECT 1 FROM property_option_defaults d
          JOIN options o ON o.id = d.optionId
          WHERE d.propertyId = ? AND o.autoOptionType = 'cleaning' AND d.offered = 1 LIMIT 1
        `).get(Number(row.propertyId)));
      } catch { return false; }
    },

    // Effective price of the cleaning option (autoOptionType='cleaning') for a property:
    // per-property override (property_option_prices) wins over the option's base price.
    // null when there is no cleaning option configured.
    getCleaningPriceForProperty(propertyId) {
      const opt = database.prepare("SELECT id, price FROM options WHERE autoOptionType = 'cleaning' LIMIT 1").get();
      if (!opt) return null;
      const override = catalogue.optionPriceOverride(opt.id, propertyId);
      return roundMoneyStrict(override ? Number(override.price) : Number(opt.price || 0));
    },

    // specs/linen/sas-bath-linen-ghost-line.md — erase a `arrivalBathLinen` billing line wherever it is still
    // stored, recomputing the end-of-stay amount from the lines that remain. Returns true when it wrote.
    dropBathLinenGhostLine(reservationId) {
      const row = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      const cleaned = dropBathLinenGhost(row.endOfStayComplementDetail);
      if (!cleaned) return false;
      writeEndOfStayDetail(reservationId, cleaned.detail, model.getMidStaySettledNotes(reservationId));
      return true;
    },

    // Bath-linen upsell offer for the arrival SAS (specs/linen/sas-bath-linen-upsell.md §3.1). Resolves the
    // « Linge de toilette » option, applies the per-property price override, and prices it PER PERSON
    // exactly as the reservation engine (the Articles head, on the option's own priceType — `per_person`
    // → persons). `persons = adults + teens + children` (babies excluded, like pricing.js). Not offered
    // when the option is missing, already on the reservation, or the computed amount is ≤ 0.
    getBathLinenOfferForReservation(reservation) {
      const empty = { available: false, unitPrice: 0, priceType: null, persons: 0, nights: 0, amount: 0, label: BATH_LINEN_LABEL, defaultCount: 0, maxCount: 0 };
      if (!reservation) return empty;
      const alreadyTaken = (reservation.options || []).some((o) => o.autoOptionType === 'bathroom_linen');
      if (alreadyTaken) return empty;
      const opt = database.prepare("SELECT id, price, priceType FROM options WHERE autoOptionType = 'bathroom_linen' LIMIT 1").get();
      if (!opt) return empty;
      const override = catalogue.optionPriceOverride(opt.id, reservation.propertyId);
      const unitPrice = roundMoneyStrict(override ? Number(override.price) : Number(opt.price || 0));
      const priceType = opt.priceType || 'per_stay';
      const persons = Number(reservation.adults || 0) + Number(reservation.teens || 0) + Number(reservation.children || 0);
      const nights = Array.isArray(reservation.nights) ? reservation.nights.length : 0;
      const { totalPrice: amount } = priceCatalogueUpsell(opt, { unitPrice, persons, nights });
      const counted = priceType === 'per_person';
      const maxCount = counted ? Math.max(persons, Number(reservation.propertyMaxGuests) || 0) : 0;
      return {
        available: amount > 0, unitPrice, priceType, persons, nights, amount, label: BATH_LINEN_LABEL, defaultCount: counted ? persons : 0, maxCount,
      };
    },

    // The bathrobe upsell offer of the arrival SAS (specs/linen/bathrobe-stay-option.md rules 4, 9, 10): same shape as the bath linen's, the count being units of the article
    // (default adults + teens, at least 1; at most max(party, capacity)). Not offered when the option is not linked to the property, archived, already on the fiche, or priced 0.
    getBathrobeOfferForReservation(reservation) {
      const empty = {
        available: false, unitPrice: 0, priceType: null, persons: 0, nights: 0, amount: 0, label: BATHROBE_LABEL, defaultCount: 0, maxCount: 0, count: 0,
      };
      if (!reservation) return empty;
      const offer = model.getSasUpsellOptions(reservation.id).bathrobe;
      if (!offer.optionId || (offer.present && !offer.sasOrigin)) return empty;
      return {
        available: offer.totalPrice > 0,
        unitPrice: offer.unitPrice,
        priceType: offer.priceType,
        persons: offer.persons,
        nights: Array.isArray(reservation.nights) ? reservation.nights.length : 0,
        amount: offer.totalPrice,
        label: offer.title || BATHROBE_LABEL,
        defaultCount: offer.defaultCount,
        maxCount: offer.maxCount,
        count: offer.count,
      };
    },

    // Prestations the arrival SAS sells (specs/sas/sas-breakfast-and-catering-upsell.md §3.3): the
    // breakfast and the « Restauration » catalogue. The wizard sends INTENT — `[{ optionId,
    // occurrences }]` for a card option, `[{ optionId, units }]` otherwise — and everything priced is
    // resolved here: the catalogue row, the per-property price override, then the engine arithmetic
    // (utils/sasOptionSale.js). An option the operator sold from the fiche is skipped: the sale step
    // is hidden for it, and its money must never be re-routed to the complement. Anything else outside
    // the offer is dropped too (rule 15), but a line this SAS already sold stays its own, whatever the
    // catalogue became since (specs/sas/reopen-completed-sas.md rule 4).
    resolveSasOptionSales(reservationId, sales) {
      if (!Array.isArray(sales) || sales.length === 0) return [];
      const res = database.prepare(`
        SELECT reservations.id AS id, propertyId, ${HAS_RESERVATION_PLATFORM ? 'platform' : 'NULL AS platform'}, ${HAS_RESERVATION_PLATFORM ? 1 : 0} AS hasPlatform, adults, teens, children, startDate, endDate,
               ${HAS_RESERVATION_CHECK_TIMES ? 'checkInTime, checkOutTime,' : "'15:00' AS checkInTime, '10:00' AS checkOutTime,"}
               ${HAS_PROPERTY_MAX_GUESTS ? 'COALESCE(p.maxGuests, 0)' : '0'} AS maxGuests,
               (SELECT COUNT(*) FROM reservation_nights rn WHERE rn.reservationId = reservations.id) AS nights
          FROM reservations
          ${HAS_PROPERTY_MAX_GUESTS ? 'LEFT JOIN properties p ON p.id = reservations.propertyId' : ''}
         WHERE reservations.id = ?
      `).get(reservationId);
      if (!res) return [];
      const persons = billablePersons(res);
      const stay = {
        startDate: res.startDate,
        endDate: res.endDate,
        checkInTime: res.checkInTime || '15:00',
        checkOutTime: res.checkOutTime || '10:00',
      };
      const held = database
        .prepare(`SELECT optionId, ${HAS_RO_SAS_ARRIVAL_ORIGIN ? 'COALESCE(sasArrivalOrigin, 0)' : '0'} AS sasArrivalOrigin
                  FROM reservation_options WHERE reservationId = ?`)
        .all(reservationId);
      // specs/resources/per-person-equipment.md rule 20 — the equipment article of a resource the stay holds is sold at arrival whatever the fiche carries of it (its managed row is not a sale).
      const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      const fiche = new Set(held.filter((r) => Number(r.sasArrivalOrigin) !== 1 && !equipment.has(Number(r.optionId))).map((r) => Number(r.optionId)));
      const sellable = offeredSaleOptionIds(buildSasSaleOffers({
        reservation: { ...res, nights: Array.from({ length: Number(res.nights) || 0 }), options: held },
        options: createOptionsModel(database).listForProperty(res.propertyId),
        cateringCategory: CATERING_CATEGORY,
        maxPersons: Number(res.maxGuests) || 0,
      }));
      for (const line of held) if (Number(line.sasArrivalOrigin) === 1) sellable.add(Number(line.optionId));
      equipment.forEach((optionId) => sellable.add(optionId));
      const readOption = database.prepare('SELECT * FROM options WHERE id = ?');
      const grantOf = sasFreeUnitsGrant(reservationId, res);
      const out = [];
      const seen = new Set();
      for (const sale of sales) {
        const optionId = Number(sale?.optionId);
        if (!optionId || seen.has(optionId) || fiche.has(optionId) || !sellable.has(optionId)) continue;
        const option = readOption.get(optionId);
        if (!option) continue;
        const override = catalogue.optionPriceOverride(optionId, res.propertyId);
        const line = priceOptionSale(option, {
          unitPrice: override ? Number(override.price) : Number(option.price || 0),
          persons,
          nights: Number(res.nights) || 0,
          stay,
          occurrences: sale?.occurrences,
          units: sale?.units,
          // How many covers each moment serves (specs/options/card-option-served-persons.md §3.3 rule 12).
          servedPersons: sale?.persons,
          maxPersons: Number(res.maxGuests) || 0,
          freeUnits: grantOf(optionId),
        });
        if (!line) continue;
        seen.add(optionId);
        out.push({ ...line, title: option.title || 'Prestation' });
      }
      return out;
    },

    // The prestations this SAS already sold, as the intent that sells them again (what a plugin's step re-sends when the dialog's sale steps never ran, so its run drops none of them).
    storedSasSaleIntents(reservationId) {
      if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
      const upsells = model.getSasUpsellOptions(reservationId);
      const upsellIds = upsellIdsOf(upsells);
      return database.prepare(`SELECT optionId, billedUnits, quantity${HAS_RO_CARD_OCCURRENCES ? ', cardOccurrences' : ''}${HAS_RO_CARD_PERSONS ? ', cardPersons' : ''} FROM reservation_options
        WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1 ORDER BY optionId`).all(reservationId)
        .filter((r) => !upsellIds.has(Number(r.optionId)))
        .map((r) => {
          let occurrences = null;
          try { occurrences = r.cardOccurrences ? JSON.parse(r.cardOccurrences) : null; } catch { occurrences = null; }
          return occurrences && occurrences.length
            ? { optionId: Number(r.optionId), occurrences, ...(r.cardPersons != null ? { persons: Number(r.cardPersons) } : {}) }
            : { optionId: Number(r.optionId), units: Number(r.billedUnits || r.quantity || 1) };
        });
    },

    // specs/sas/sas-arrival-total-server-side.md rules 6-7 — the arrival SAS sends INTENT for the lines it
    // writes as custom rows: a linen element by `itemId` + `qty` (priced here from « Facturables »), a
    // line kept from a previous run by its `customOptionId` (its stored amount is read, never sent).
    // Returns the complement items the planner and the commit take: `{ key, label, qty, unitPrice,
    // amount, offered }`. An unknown item, a non-positive quantity or a row that is not this SAS's own
    // is dropped.
    resolveSasArrivalItems(reservationId, { linenItems, keptLines } = {}) {
      const out = [];
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM linen_priced_items').all(); } catch { priced = []; }
      const byId = new Map(priced.map((i) => [Number(i.id), i]));
      for (const line of (Array.isArray(linenItems) ? linenItems : [])) {
        const item = byId.get(Number(line && line.itemId));
        const qty = Math.round(Number(line && line.qty) || 0);
        if (!item || !(qty > 0)) continue;
        const unitPrice = round2(item.price);
        const amount = round2(unitPrice * qty);
        if (!(amount > 0)) continue;
        out.push({
          key: `bed:${Number(item.id)}`, label: String(item.label).trim(), qty, unitPrice, amount, offered: Boolean(line.offered),
        });
      }
      const ownRow = database.prepare(`SELECT id, description, amount, ${HAS_RCO_QUANTITY ? 'quantity' : '1 AS quantity'} FROM reservation_custom_options
        WHERE id = ? AND reservationId = ? AND sasArrivalOrigin = 1${HAS_RCO_SAS_LINE_KEY ? ' AND sasLineKey IS NULL' : ''}`);
      const seen = new Set();
      for (const line of (Array.isArray(keptLines) ? keptLines : [])) {
        const id = Number(line && line.customOptionId);
        if (!id || seen.has(id)) continue;
        const row = ownRow.get(id, reservationId);
        if (!row || !(Number(row.amount) > 0)) continue;
        seen.add(id);
        const amount = round2(row.amount);
        const qty = Math.max(1, Math.round(Number(row.quantity) || 1));
        out.push({
          key: `kept:${id}`, label: String(row.description).trim(), qty, unitPrice: round2(amount / qty), amount, offered: Boolean(line.offered),
        });
      }
      return out;
    },

    /**
     * The arrival SAS plan (specs/sas/sas-arrival-total-server-side.md §3.1): the recap lines, the stored
     * complement before and after this run, and what the commit will write. PURE READ — the preview
     * calls it on a draft, `commitArrivalSas` calls it at the start of its transaction and writes what
     * it says. One computation, two callers: they cannot diverge.
     *
     * `input` is the commit's own input: `complementItems` (resolved, plugin items included),
     * `cleaningAdded` / `bathLinenAdded` (tri-state), `cleaningOffered` / `bathLinenOffered`,
     * `soldOptions` (intent, or undefined), `offeredExtras` (authoritative refs, or undefined).
     */
    planArrivalSas(reservationId, input = {}, { withExistingLines = true, lockOwedPaidLines = false } = {}) {
      const { complementItems = [], soldOptions, offeredExtras } = input;
      const intents = upsellIntentsOf(input);
      const row = database.prepare(`SELECT complementAmount, complementPaid${HAS_COMPLEMENT_OVERRIDES ? ', complementAmountOverride' : ''} FROM reservations WHERE id = ?`).get(reservationId);
      if (!row) return null;
      const paid = Number(row.complementPaid || 0) === 1;
      // What THIS run writes as SAS-origin rows (and, rule 90.3, the evening components it puts on a session line).
      // A component item may be 0 €: the evening of sessions that left the evening band shrinks the component back to nothing.
      const { lines: items, hosted } = splitComponentItems(reservationId, (complementItems || [])
        .filter((i) => i && String(i.label || '').trim() && (Number(i.amount) > 0 || (i.component && Number(i.amount) === 0)))
        .map((i) => ({ ...i, label: String(i.label).trim(), amount: round2(i.amount), offered: Boolean(i.offered) })), { open: !paid });
      const override = HAS_COMPLEMENT_OVERRIDES && row.complementAmountOverride != null ? Number(row.complementAmountOverride) : null;
      // The itemised pre-existing complement is for the recap only: the commit, which never renders,
      // skips it (the totals below never read it).
      const r = (withExistingLines && model.getByIdWithDetails(reservationId)) || { options: [], resources: [] };

      // The pre-existing complement, itemised as the recap shows it, with this run's « Offrir » set.
      const lines = [];
      const recapFirst = { option: new Map(), resource: new Map() };
      for (const [list, kind, field] of [[r.options, 'option', 'optionId'], [r.resources, 'resource', 'resourceId']]) {
        for (const x of list || []) {
          if (Number(x.isCustom || 0) === 1 || x.lineId == null) continue;
          const held = recapFirst[kind].get(Number(x[field]));
          if (held == null || Number(x.lineId) < held) recapFirst[kind].set(Number(x[field]), Number(x.lineId));
        }
      }
      const offeredSet = Array.isArray(offeredExtras)
        ? new Set(offeredExtras.filter((x) => x && x.kind && x.id != null).map((x) => refKeyOf(x, recapFirst)))
        : null;
      const isOffered = (key, storedOffered) => (offeredSet ? offeredSet.has(key) : storedOffered);
      const complementCollected = paid;
      const extras = [
        ...(r.options || []).map((x) => ({ ...x, refKind: Number(x.isCustom || 0) === 1 ? 'custom' : 'option', refId: Number(x.isCustom || 0) === 1 ? x.customOptionId : x.optionId })),
        ...(r.resources || []).map((x) => ({ ...x, refKind: 'resource', refId: x.resourceId })),
      ];
      // Rule 102 (stabilisation loop t2, N-1) — a line a card paid before the arrival is not asked again: the recap lists what is left of it.
      const prepaidLeft = withExistingLines && HAS_MID_STAY_NOTES
        ? { ...settledByKey(model.getMidStaySettledNotes(reservationId).filter((note) => note && note.beforeArrival)) }
        : {};
      const noteKeyOf = (x) => (x.refKind === 'custom'
        ? extraLineKey({ isCustom: true, description: x.title || x.description })
        : require('../../catalogue/models/extraSalesModel').keyOfLine(reservationId, x.refKind, x.lineId));
      // Rule 108 (loop t7 D7-1) — an offered paid line whose money a refund gave back is not put back: the dialog shows it offered, no toggle.
      const refundedKeys = withExistingLines && HAS_MID_STAY_NOTES
        ? new Set(require('../../payments/utils/paidLineJudgment').refundedLoweredLines(database, reservationId).map((line) => line.key)) : new Set();
      // Reception-role-checkin-only rule 18 (loop t8 A8-1) — for reception, an offered paid line whose money is owed back stays offered too.
      const owedKeys = lockOwedPaidLines && withExistingLines && HAS_MID_STAY_NOTES
        ? new Set(Object.keys(require('../../payments/utils/paidLineJudgment').owedBackByKey(database, reservationId))) : new Set();
      for (const x of extras) {
        // A line the fiche stamped at the arrival (the excess of a settled plan, loop t3 T3-4) is collected there whatever its routing flag.
        if ((Number(x.inComplement) !== 1 && x.collectAt !== 'arrival') || Number(x.sasArrivalOrigin || 0) === 1) continue;
        // Loop t3, T3-3 — the recap lists what the arrival complement collects: a line moved to the departure (its moment says so, its routing
        // stays) is collected there, never at the door.
        if (x.collectAt === 'departure') continue;
        if (!(Number(x.originalTotalPrice ?? x.totalPrice ?? 0) > 0)) continue;
        const storedOffered = Number(x.offered || 0) === 1;
        const hostsEvening = x.refKind === 'resource' && hosted.some((c) => c.lineId === Number(x.lineId));
        const noteKey = Object.keys(prepaidLeft).length ? noteKeyOf(x) : null;
        // …and a line at what it is worth once its own discount is taken (rule 39), as the complement collects it.
        const ownDiscount = storedOffered ? 0 : Number(x.discountCents || 0) / 100;
        const fullReal = round2(Math.max(0, (storedOffered ? (x.originalTotalPrice ?? x.totalPrice) : (x.totalPrice ?? x.originalTotalPrice))
          - ownDiscount - (hostsEvening ? eveningCentsOf(x.components) / 100 : 0)));
        const prepaid = !storedOffered && noteKey && prepaidLeft[noteKey] > 0 ? Math.min(fullReal, prepaidLeft[noteKey]) : 0;
        if (prepaid > 0) prepaidLeft[noteKey] = round2(prepaidLeft[noteKey] - prepaid);
        const real = round2(fullReal - prepaid);
        if (prepaid > 0 && real <= 0) continue;
        if (hostsEvening && real <= 0) continue;
        const key = x.refKind === 'custom' ? `custom:${Number(x.refId)}` : lineRefKey(x.refKind, x.refId, x.lineId, recapFirst[x.refKind]);
        const offerLocked = storedOffered && (refundedKeys.size || owedKeys.size) && (refundedKeys.has(noteKeyOf(x)) || owedKeys.has(noteKeyOf(x)));
        // Loop t9 A9-4 — a locked line reads as stored whatever the draft (a draft read before the line was offered); A9-2 — so does every line
        // of a collected complement: its lines cannot be offered from the SAS (sas-offer-complement-lines rule 12), nothing would be written.
        const offered = offerLocked || complementCollected ? storedOffered : isOffered(key, storedOffered);
        lines.push({
          key, group: 'existing', label: String(x.title || x.name || 'Prestation'),
          qty: Number(x.billedUnits || x.quantity || 1), unitPrice: round2(x.unitPrice),
          real, billed: offered ? 0 : real, offerable: !complementCollected, offered,
          ...(offerLocked ? { offerLocked: true } : {}),
        });
      }
      const extraGuestsReal = round2(r.extraGuestComplementSurcharge);
      if (extraGuestsReal > 0) {
        const count = Number(r.extraGuestComplementCount || 1);
        const storedGuestsOffered = Number(r.extraGuestSurchargeOffered || 0) === 1;
        const offered = complementCollected ? storedGuestsOffered : isOffered('extraGuests:0', storedGuestsOffered);
        lines.push({
          key: 'extraGuests:0', group: 'existing', label: `Voyageurs ajoutés · ${count} pers.`,
          qty: count, unitPrice: round2(extraGuestsReal / count), real: extraGuestsReal,
          billed: offered ? 0 : extraGuestsReal, offerable: !complementCollected, offered,
        });
      }
      const taxAmount = round2(r.touristTaxInComplementAmount);
      if (taxAmount > 0) {
        lines.push({
          key: null, group: 'existing', label: complementTaxIsAddition(r, taxAmount) ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour', qty: 1, unitPrice: taxAmount,
          real: taxAmount, billed: taxAmount, offerable: false, offered: false,
        });
      }

      // Rule 58 — and what a closed installment plan leaves to the arrival, on the line the complement's detail names.
      const planRestLine = withExistingLines ? arrivalComplementDetailFromReservation(r).detail.find((l) => l.kind === 'installmentRest') : null;
      if (planRestLine) {
        lines.push({
          key: null, group: 'existing', label: planRestLine.label, qty: 1, unitPrice: planRestLine.amount,
          real: planRestLine.amount, billed: planRestLine.amount, offerable: false, offered: false,
        });
      }

      // What THIS run writes as SAS-origin rows, priced by the same resolvers the commit uses.
      const upsells = model.getSasUpsellOptions(reservationId, upsellCountsOf(intents));
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      const sasRows = HAS_RO_SAS_ARRIVAL_ORIGIN
        ? database.prepare(`SELECT ro.optionId, ro.totalPrice, ro.billedUnits, ro.unitPrice, COALESCE(ro.offered, 0) AS offered, o.title, ${HAS_RO_SAS_SESSION_UNITS ? 'ro.sasSessionUnits' : 'NULL AS sasSessionUnits'}
          FROM reservation_options ro LEFT JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND COALESCE(ro.sasArrivalOrigin, 0) = 1`).all(reservationId)
          .map((x) => ({ ...x, session: x.sasSessionUnits == null ? equipmentArticles.has(Number(x.optionId)) : Number(x.sasSessionUnits) > 0 }))
        : [];
      // The upsell's stored row is the article's SAS row that is not the sessions' sale.
      const storedRow = (optionId) => (optionId == null ? null : sasRows.find((x) => Number(x.optionId) === Number(optionId) && !x.session) || null);
      const upsellIds = upsellIdsOf(upsells);
      const outcomes = Object.fromEntries(SAS_UPSELL_NAMES.map((name) => [name, upsellOutcome({
        offer: upsells[name], stored: storedRow(upsells[name].optionId), wanted: intents[name].wanted, offered: intents[name].offered,
      })]));
      const sales = Array.isArray(soldOptions) ? model.resolveSasOptionSales(reservationId, soldOptions) : null;
      const soldLines = sales
        ? sales.map((l) => ({ optionId: Number(l.optionId), label: l.title, qty: Number(l.billedUnits), unitPrice: round2(l.unitPrice), total: round2(l.totalPrice), moments: Array.isArray(l.cardOccurrences) ? l.cardOccurrences.length : null, servedPersons: l.servedPersons }))
        : sasRows.filter((x) => !upsellIds.has(Number(x.optionId)) || x.session).map((x) => ({
          optionId: Number(x.optionId), label: x.title || 'Prestation', qty: Number(x.billedUnits || 1), unitPrice: round2(x.unitPrice), total: round2(x.totalPrice), moments: null, servedPersons: null,
        }));
      const newOptionSum = HAS_RO_SAS_ARRIVAL_ORIGIN
        ? round2(SAS_UPSELL_NAMES.reduce((sum, name) => sum + outcomes[name].total, 0) + soldLines.reduce((s, l) => s + l.total, 0))
        : 0;
      const itemsSum = round2([...items, ...hosted].filter((i) => !i.offered).reduce((s, i) => s + i.amount, 0));

      // The recap's « + » lines, in the order the dialog has always shown them.
      const itemLine = (i, group) => ({
        key: group === 'plugin' ? null : (i.key || null), group, label: i.label,
        qty: Number(i.qty || 1), unitPrice: round2(i.unitPrice ?? i.amount),
        real: i.amount, billed: i.offered ? 0 : i.amount, offerable: group !== 'plugin' && Boolean(i.key), offered: i.offered,
      });
      for (const i of items.filter((x) => !x.sasLineKey && String(x.key || '').startsWith('bed:'))) lines.push(itemLine(i, 'added'));
      const upsellLine = (key, label, offer, outcome) => {
        if (outcome.action !== 'write' && outcome.action !== 'keep') return;
        lines.push({
          key, group: 'added', label, qty: Number(offer.billedUnits || 1) || 1, unitPrice: round2(offer.unitPrice),
          real: outcome.real, billed: outcome.offered ? 0 : outcome.real, offerable: true, offered: outcome.offered,
        });
      };
      SAS_UPSELL_NAMES.forEach((name) => upsellLine(name, upsellLabelOf(name, upsells[name]), upsells[name], outcomes[name]));
      for (const l of soldLines) {
        lines.push({
          key: null, group: 'added', optionId: l.optionId, moments: l.moments, servedPersons: l.servedPersons, label: l.label, qty: l.qty, unitPrice: l.unitPrice,
          real: l.total, billed: l.total, offerable: false, offered: false,
        });
      }
      for (const i of [...items, ...hosted].filter((x) => x.sasLineKey && x.amount > 0)) lines.push(itemLine(i, 'plugin'));
      for (const i of items.filter((x) => !x.sasLineKey && !String(x.key || '').startsWith('bed:'))) lines.push(itemLine(i, 'kept'));

      const addedBilled = round2(itemsSum + newOptionSum);
      if (paid) {
        // A collected complement never moves (specs/sas/frozen-complement-trusts-client.md): what the run adds
        // is collected apart — the recap's « encaisser le supplément » warning.
        const stored = round2(row.complementAmount);
        // specs/sas/sas-breakfast-and-catering-upsell.md rule 17 (audit R26 H1) — the sale would ride the end-of-stay complement, which
        // freezes once collected: one collected outside the departure SAS takes no sale that adds money.
        // Rules 34-35 — what this run ADDS to the end-of-stay complement beyond what the collected complement holds (and the
        // end-of-stay detail already carries) per key, for sales, upsells and custom items alike: the very amount the commit writes.
        const routing = frozenRouting(reservationId, sasLinesAfter(reservationId, {
          upsells, intents, sales, items,
        }));
        // specs/sas/sas-breakfast-and-catering-upsell.md rule 17 (audit R26 H1) — the lines ride the end-of-stay complement, which
        // freezes once collected: one collected outside the departure SAS takes no run that adds money.
        // For the CHECK-IN, an end-of-stay complement collected by the departure SAS is just as closed: its amount is frozen, so
        // a line routed there would be billed nowhere and one taken out would leave finalPrice below what was collected.
        const eosRow = database.prepare('SELECT endOfStayComplementPaid, endOfStayComplementPaidCash FROM reservations WHERE id = ?').get(reservationId) || {};
        const endOfStayCollected = Number(eosRow.endOfStayComplementPaid || 0) === 1 || Number(eosRow.endOfStayComplementPaidCash || 0) === 1;
        const saleRaisesCollectedEndOfStay = routing.added > 0 && endOfStayCollected;
        const removesFromCollectedEndOfStay = routing.shrinks && endOfStayCollected;
        return {
          paid, override, lines, items, hosted, sales, upsells, existingTotal: stored, addedTotal: addedBilled, saleRaisesCollectedEndOfStay, removesFromCollectedEndOfStay,
          engineAfter: stored, arrivalComplementTotal: stored, supplementOutsideComplement: routing.added, adjusted: null,
        };
      }
      const { delta } = planOfferedComplementExtras(reservationId, offeredExtras, { skipSasOrigin: true });
      const priorCustom = round2(database.prepare(
        'SELECT COALESCE(SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END), 0) AS s FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1',
      ).get(reservationId).s);
      const priorSum = round2(priorCustom + sasRows.reduce((s, x) => s + Number(x.totalPrice || 0), 0));
      const arithmetic = arrivalComplementAfter({
        stored: Number(row.complementAmount || 0), offerDelta: delta, override, priorSum, added: addedBilled,
      });
      // Rule 90.1 — the totals are the commit's own: its write played inside a transaction rolled back, the complement read from the
      // stored row it leaves. Only a model without the engine keeps the arithmetic.
      let after = arithmetic;
      // Rule 117 (loop t8 S8-1) — the acompte and the solde the commit leaves (rules 109, 118 move them with the paid lines it bills again or
      // offers): the « Séjour à régler » the recap shows and the commit marks paid. Null without the engine: the stored ones stand.
      let stayAfter = null;
      let planCredits = null;
      if (arrivalComplementEngine) {
        const ROLLBACK = Symbol('arrival-plan');
        try {
          database.transaction(() => {
            const written = writeArrivalComplement(reservationId, {
              items, hosted, sales, upsells, offeredExtras, intents, arithmetic: arithmetic.engineAfter,
            });
            after = { engineAfter: written.engineAfter, stored: written.stored, existingTotal: Math.max(0, round2(written.engineAfter - addedBilled)) };
            stayAfter = database.prepare('SELECT depositAmount, balanceAmount FROM reservations WHERE id = ?').get(reservationId) || null;
            // Loop t9 A9-1 — the rule-104 credit THIS plan takes (a sale paid by note money owed back): read on the row the commit leaves, so
            // the recap's « Déjà réglé » line explains the complement the plan asks, not the stored one.
            try {
              planCredits = (require('../../pricing/utils/extraSale').saleDetailOf(reservationId) || {}).credits || null;
            } catch {
              planCredits = null;
            }
            throw ROLLBACK;
          })();
        } catch (err) {
          if (err !== ROLLBACK && !(err && err.stayUnavailable)) throw err;
        }
      }
      return {
        paid,
        override,
        lines,
        items,
        hosted,
        sales,
        upsells,
        existingTotal: after.existingTotal,
        addedTotal: addedBilled,
        engineAfter: after.engineAfter,
        arrivalComplementTotal: after.stored,
        stayAfter: stayAfter ? { depositAmount: Number(stayAfter.depositAmount || 0), balanceAmount: Number(stayAfter.balanceAmount || 0) } : null,
        credits: planCredits,
        supplementOutsideComplement: 0,
        adjusted: override != null && round2(after.stored) !== round2(after.engineAfter)
          ? { amount: after.stored, engineAmount: after.engineAfter } : null,
      };
    },

    // Single commit for the arrival SAS. `complementItems` = [{ label, amount }] (missing linen
    // elements + optionally the cleaning charge). Written as custom options inComplement=1 +
    // sasArrivalOrigin=1. Re-openable SAS: a re-commit REPLACES the SAS-origin complement lines
    // instead of appending (complementAmount adjusted by new − previous SAS sum), so it never
    // double-charges (specs/sas/reopen-completed-sas.md §4). A paid complement stays frozen.
    // Same itemisation from a reservation the caller already loaded (`getByIdWithDetails` shape).
    arrivalComplementDetailOf(reservation, options = {}) {
      return arrivalComplementDetailFromReservation(reservation, options);
    },

    // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 6 — itemise the arrival complement so
    // the departure SAS can recall it line-by-line.
    buildArrivalComplementDetail(reservationId, options = {}) {
      const r = model.getByIdWithDetails(reservationId);
      if (!r) return { amount: 0, paid: 0, detail: [] };
      return arrivalComplementDetailFromReservation(r, options);
    },

    // ── Prestations vendues en cours de séjour ────────────────────────────────
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md. The baseline is the extras as they stood
    // when the stay started; everything above it is sold mid-stay and billed in the end-of-stay
    // complement. Read straight from the child tables so it reflects the state BEFORE the save that
    // triggers the capture.

    // Extra lines in the shape `midStayExtras` keys them by (custom lines carry their label).
    readExtraLines(reservationId) {
      const lineId = (table) => (hasLineId(database, table) ? 'lineId, ' : '');
      // The moment a line is collected (pricing-components rule 20): a line sold for the departure is not an arrival line (end-review V-5).
      const columnsOf = (table) => new Set(database.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
      const moment = (table) => (columnsOf(table).has('collectAt') ? ', collectAt' : '');
      // A line's own discount (pricing-components rule 39) is weighed as the engine weighs it: the line nets it (loop t3, T3-8). The stored
      // amount is the gross; a baseline laid from it would hold a discounted line above what it is worth, and every later save would read
      // it as reduced (ARRIVAL_EXTRAS_FROZEN).
      const discount = (table) => (columnsOf(table).has('discountCents') ? ', discountCents' : '');
      const net = (amount, row) => Math.max(0, round2(Number(amount || 0) - Number(row.discountCents || 0) / 100));
      const options = database.prepare(`SELECT ${lineId('reservation_options')}optionId, totalPrice, offered${moment('reservation_options')}${discount('reservation_options')} FROM reservation_options WHERE reservationId = ?`).all(reservationId);
      const resources = database.prepare(`SELECT ${lineId('reservation_resources')}resourceId, totalPrice, offered${moment('reservation_resources')}${discount('reservation_resources')} FROM reservation_resources WHERE reservationId = ?`).all(reservationId);
      const customs = database.prepare(`SELECT id, description, amount, offered${moment('reservation_custom_options')}${discount('reservation_custom_options')} FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId);
      // Rule 85: a later sale of an article is a line of its own (`lineId` + `lineKey`); the article's first line keeps the legacy key.
      const identified = (table, rows, make) => keyLines(table, rows).map(({ row, key }) => ({
        ...make(row), ...(row.lineId != null ? { lineId: Number(row.lineId) } : {}), ...(key.startsWith('line:') ? { lineKey: key } : {}),
      }));
      const collectAt = (row) => (row.collectAt ? { collectAt: row.collectAt } : {});
      return [
        ...identified('reservation_options', options, (o) => ({ optionId: Number(o.optionId), totalPrice: net(o.totalPrice, o), offered: Number(o.offered || 0), ...collectAt(o) })),
        ...identified('reservation_resources', resources, (r) => ({ resourceId: Number(r.resourceId), totalPrice: net(r.totalPrice, r), offered: Number(r.offered || 0), ...collectAt(r) })),
        // A custom line stores its ORIGINAL amount; an offered one is worth 0 like in the engine.
        ...customs.map((c) => ({
          isCustom: true,
          customOptionId: Number(c.id),
          title: c.description,
          totalPrice: Number(c.offered || 0) === 1 ? 0 : net(c.amount, c),
          offered: Number(c.offered || 0),
          ...collectAt(c),
        })),
      ];
    },

    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 8 — the « Forcer en complément » routing as stored,
    // so a save inside the window can carry it back untouched whatever the payload says.
    // specs/reservations/reservation-save-keeps-pricing.md rule 19 — and the custom lines' contribs, carried by every priced save.
    // Pricing-components rule 85 (loop t9 B9-5) — a stay may hold several lines of one article (a solde line paid, the same article sold again
    // at the arrival): the routing is stored per LINE (`optionLines` / `resourceLines`, by `lineId`), and the per-article maps are only the
    // fallback of a body line that carries no `lineId`.
    getStoredRouting(reservationId) {
      const flag = (r) => Number(r.inComplement || 0);
      const optionRows = database.prepare('SELECT optionId AS id, lineId, COALESCE(inComplement, 0) AS inComplement FROM reservation_options WHERE reservationId = ?')
        .all(reservationId);
      const resourceRows = database.prepare('SELECT resourceId AS id, lineId, COALESCE(inComplement, 0) AS inComplement FROM reservation_resources WHERE reservationId = ?')
        .all(reservationId);
      const byLine = (rows) => new Map(rows.filter((r) => r.lineId != null).map((r) => [Number(r.lineId), flag(r)]));
      return {
        options: new Map(optionRows.map((r) => [Number(r.id), flag(r)])),
        resources: new Map(resourceRows.map((r) => [Number(r.id), flag(r)])),
        optionLines: byLine(optionRows),
        resourceLines: byLine(resourceRows),
        customs: database.prepare(`SELECT id, description, COALESCE(inComplement, 0) AS inComplement, acompteContribTtc, soldeContribTtc FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)} ORDER BY sortOrder, id`)
          .all(reservationId).map((r) => ({
            id: Number(r.id), description: r.description, inComplement: flag(r), acompteContribTtc: r.acompteContribTtc, soldeContribTtc: r.soldeContribTtc,
          })),
      };
    },

    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the ready-to-render lock of a fiche: is it
    // locked, may its extras still be edited, and the floor of every line sold at arrival.
    getEditLock(reservationId, { today, nowTime, now = null }) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      const lines = model.readExtraLinesWithQuantity(reservationId);
      // A locked fiche has started: with no baseline captured yet, what it carries now IS what was sold
      // at arrival, exactly what the next save will pin.
      const baseline = model.getArrivalExtrasBaseline(reservationId) || JSON.stringify(arrivalBaselineOf(lines, row.midStaySettledNotes));
      // Rule 102 — the lock the fiche shows is the stay clock's, the one the save and the sale read.
      const at = now || (nowTime ? new Date(`${today}T${nowTime}:00`) : null);
      let phase = null;
      try {
        phase = at && !Number.isNaN(at.getTime()) ? stayClockModel.create(database).phaseForReservation(row.id, at) : null;
      } catch (err) {
        if (err.code !== 'STAY_CLOCK_INVALID') throw err;
      }
      // Rule 123 (loop t11 S11-1) — a free line the stay's claims name keeps its label whatever the window: the fiche greys it.
      const paidKeys = new Set(require('../../payments/utils/paidLineJudgment').paidCustomKeys(row));
      const paidCustomOptionIds = lines.filter((line) => line.isCustom && paidKeys.has(extraLineKey(line))).map((line) => Number(line.customOptionId));
      return { ...buildEditLock(row, today, baseline, lines, nowTime, phase ? phase.started : null), paidCustomOptionIds };
    },

    // `readExtraLines` plus the units of each line — what the arrival floors of a locked fiche count
    // (specs/sas/mid-stay-extras-on-locked-fiche.md rules 6 and 13). A custom line is one unit.
    readExtraLinesWithQuantity(reservationId) {
      // Rule 85: the units of each stored LINE (`lineId`), the article's first line when a schema predates it.
      const quantities = (table, idColumn) => {
        const byLine = hasLineId(database, table);
        const units = new Map();
        for (const row of database.prepare(`SELECT ${byLine ? 'lineId, ' : ''}${idColumn} AS id, quantity FROM ${table} WHERE reservationId = ?`).all(reservationId)) {
          const key = byLine ? `line:${row.lineId}` : `article:${row.id}`;
          units.set(key, Number(row.quantity || 0));
        }
        return { units, byLine, get: (line, id) => units.get(line.lineId != null && byLine ? `line:${line.lineId}` : `article:${id}`) };
      };
      const optionUnits = quantities('reservation_options', 'optionId');
      // What the fiche's field shows for a non-card line, so a floor can speak its unit
      // (specs/options/non-card-option-served-persons.md rule 17). No count for any other price type.
      const stay = database.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(reservationId);
      const optionLid = hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : '';
      const lineSlot = (row) => (row.lineId != null ? `line:${row.lineId}` : `article:${row.optionId}`);
      const optionCounts = new Map(database.prepare(`
        SELECT ${optionLid}ro.optionId, ro.billedUnits, ro.priceType FROM reservation_options ro
        JOIN options o ON o.id = ro.optionId
        WHERE ro.reservationId = ? AND COALESCE(o.showsPlanningCard, 0) = 0
      `).all(reservationId).map((row) => [lineSlot(row), typedCountOf(row, stay)]));
      // specs/options/non-card-option-served-persons.md rule 37 (audit R22-6, 2026-11-05) — an offered planning-card line bills
      // 0 €: only the persons it stored can say what was sold. NULL follows the party and is never compared.
      for (const row of database.prepare(`
        SELECT ${optionLid}ro.optionId, ro.cardPersons FROM reservation_options ro
        JOIN options o ON o.id = ro.optionId
        WHERE ro.reservationId = ? AND COALESCE(o.showsPlanningCard, 0) = 1 AND COALESCE(ro.offered, 0) = 1 AND ro.cardPersons IS NOT NULL
      `).all(reservationId)) optionCounts.set(lineSlot(row), Number(row.cardPersons));
      const optionOccurrences = new Map(database.prepare(`SELECT ${optionLid.replace(/ro\./g, '')}optionId, cardOccurrences FROM reservation_options WHERE reservationId = ?`)
        .all(reservationId).map((row) => {
          let list = [];
          try { list = row.cardOccurrences ? JSON.parse(row.cardOccurrences) : []; } catch { list = []; }
          return [lineSlot(row), (Array.isArray(list) ? list : []).map((o) => ({ date: o.date, time: o.time }))];
        }));
      const resourceUnits = quantities('reservation_resources', 'resourceId');
      const hourlyResources = new Set(database.prepare(
        "SELECT id FROM resources WHERE priceType = 'per_hour' OR COALESCE(isComplex, 0) = 1",
      ).all().map((row) => Number(row.id)));
      return model.readExtraLines(reservationId).map((line) => {
        if (line.optionId != null) {
          const slot = lineSlot(line);
          return { ...line, quantity: optionUnits.get(line, line.optionId), occurrences: optionOccurrences.get(slot), typedCount: optionCounts.get(slot) };
        }
        if (line.resourceId != null) {
          return { ...line, quantity: resourceUnits.get(line, line.resourceId), hourly: hourlyResources.has(line.resourceId) };
        }
        return { ...line, quantity: 1 };
      });
    },

    // The baseline the ENGINE should use right now. It is captured lazily, on the first save at/after
    // `startDate`, so a stay that started but was never re-saved has none yet — and the live preview
    // would then show a mid-stay sale as nothing at all. Synthesize the very baseline the next save
    // WOULD store (the extras currently stored), so the preview matches the post-save reality
    // without the read path ever writing (specs/sas/mid-stay-notes.md §4.1).
    resolveArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      if (!arrivalExtrasBaselineIsDue(row)) return null;
      return JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
    },

    // Pricing-components rule 103 — the one judge of « does a sale taken now go to the departure? »: the engine carves the extras above a
    // baseline out to the end-of-stay complement whenever `resolveArrivalExtrasBaseline` answers one — a stored baseline, or one due (the
    // stay clock has started, or the arrival complement is collected and closed). The sale's moment, its stamp, the moves and the sale
    // detail read this same answer, so the label and the bucket the money lands in are never two clocks. Read at the gesture's `now`.
    extrasCarvedOut(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) {
        const phase = stayClockModel.create(database).phaseForReservation(row.id, stayClockModel.gestureNow());
        return Boolean(phase && phase.started);
      }
      return Boolean(row.arrivalExtrasBaseline) || arrivalExtrasBaselineIsDue(row);
    },

    // No baseline, and none due: what is sold now joins the ordinary balance (specs/sas/mid-stay-notes.md rule 23).
    arrivalBaselineNotDue(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return false;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      return Boolean(row) && !row.arrivalExtrasBaseline && !arrivalExtrasBaselineIsDue(row);
    },

    getArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT arrivalExtrasBaseline FROM reservations WHERE id = ?').get(reservationId);
      return (row && row.arrivalExtrasBaseline) || null;
    },

    // Capture the baseline once, from the CURRENT lines, when the stay has started. Idempotent: an
    // already-captured baseline is never overwritten (that would swallow the mid-stay sales).
    captureArrivalExtrasBaselineIfDue(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      if (!arrivalExtrasBaselineIsDue(row)) return null;
      const baseline = JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(baseline, reservationId);
      return baseline;
    },

    // Same capture, without the date gate: the arrival SAS IS the moment the stay starts (it marks the
    // check-in done), so a check-in that sells a prestation on an already-collected complement needs
    // the pre-sale state pinned right now — else the sale would have no baseline to stand above and
    // its money would never reach the end-of-stay complement
    // (specs/sas/sas-breakfast-and-catering-upsell.md §3.4). Idempotent: an existing baseline is kept.
    // What `captureArrivalExtrasBaseline` would store, without writing it: the stored baseline, else the
    // one the extras carried now would pin.
    peekArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      return row.arrivalExtrasBaseline || JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
    },

    captureArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      const baseline = JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(baseline, reservationId);
      return baseline;
    },

    // Rule 102 (guest-app rule 110 a) — the keys of an open arrival complement (check-in hour passed, arrival not validated, complement not
    // collected) a gesture touched: each holds in the baseline what its arrival lines now hold (0 → the key goes), so a line removed at the
    // door leaves nothing behind and a line re-sold there is never read as a sale of the stay.
    rebaseArrivalExtrasKeys(reservationId, keys) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE || !keys || keys.length === 0) return;
      const row = database.prepare('SELECT arrivalExtrasBaseline, midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
      if (!row || !row.arrivalExtrasBaseline) return;
      const baseline = parseBaseline(row.arrivalExtrasBaseline) || {};
      // A touched key's lines are its arrival's: the stamped ones, and the line this very write appended (its moment is stamped after it).
      const arrival = arrivalBaselineOf(model.readExtraLines(reservationId).filter((line) => line.collectAt !== 'departure'), row.midStaySettledNotes);
      for (const key of new Set(keys)) {
        if (Number(arrival[key] || 0) > 0) baseline[key] = arrival[key];
        else delete baseline[key];
      }
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(JSON.stringify(baseline), reservationId);
    },

    // Fold specific keys into the baseline at their CURRENT amount — used by the arrival SAS for the
    // lines it writes itself (§3.1 rule 4): they belong to the arrival complement by construction and
    // must never drift into the end-of-stay one, even when the SAS is re-run days later.
    addKeysToArrivalExtrasBaseline(reservationId, keys) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE || !keys || keys.length === 0) return;
      const stored = model.getArrivalExtrasBaseline(reservationId);
      if (!stored) return; // no baseline yet → the capture will include these lines anyway.
      const baseline = parseBaseline(stored) || {};
      const current = buildExtrasBaseline(model.readExtraLines(reservationId));
      let changed = false;
      for (const key of new Set(keys)) {
        const amount = Number(current[key] || 0);
        if (amount > 0 && Number(baseline[key] || 0) !== amount) { baseline[key] = amount; changed = true; }
      }
      if (!changed) return;
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(JSON.stringify(baseline), reservationId);
    },

    // ── Notes en séjour (specs/sas/mid-stay-notes.md) ─────────────────────────────
    // A note is ONE punctual collection during the stay. Settling MOVES stored amounts from the
    // end-of-stay remainder into the register, inside a single transaction: the invariant
    // « remainder + register = everything sold mid-stay » holds at every step, and no money is ever
    // re-priced here (the engine reconverges on the next save because remaining = midStay − settled).

    getMidStaySettledNotes(reservationId) {
      if (!HAS_MID_STAY_NOTES) return [];
      const row = database.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
      return parseNotes(row && row.midStaySettledNotes);
    },

    /**
     * @param {Array} items `[{ key, amount }]` — what the operator put on the note. Each amount is
     *        validated against the STORED remainder of its key (never against a recomputed price).
     * @param {boolean} cash « Caisse interne » → collected, but off the books.
     * @returns {object} the stored note.
     * @throws {Error} `code` = END_OF_STAY_SETTLED | NOTE_EMPTY | NOTE_AMOUNT_INVALID
     */
    settleMidStayNote(reservationId, { items = [], cash = false } = {}) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_EMPTY', 'Notes en séjour indisponibles.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        // Remaining lines per key, in stored order — an amount is consumed across them.
        const midByKey = new Map();
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) {
          const key = line.key || extraLineKey(line);
          if (!midByKey.has(key)) midByKey.set(key, []);
          midByKey.get(key).push({ ...line, key });
        }

        const noteLines = [];
        for (const item of (items || [])) {
          const key = item && String(item.key || '');
          const asked = round2(item && item.amount);
          const lines = midByKey.get(key) || [];
          const remaining = round2(lines.reduce((s, l) => s + Number(l.amount || 0), 0));
          if (!key || asked <= 0) throw midStayError('NOTE_AMOUNT_INVALID', 'Montant de note invalide.');
          // 0.005 tolerance: the client's amount comes from the engine, rounded to the cent.
          if (asked > round2(remaining + 0.005)) {
            throw midStayError('NOTE_AMOUNT_INVALID', `Montant supérieur au reste à percevoir (${historyMoney(remaining)}).`);
          }
          let left = Math.min(asked, remaining);
          const taken = { label: lines[0].label, unitPrice: Number(lines[0].unitPrice || 0), amount: 0 };
          for (const line of lines) {
            if (left <= 0) break;
            const part = round2(Math.min(Number(line.amount || 0), left));
            taken.amount = round2(taken.amount + part);
            line.amount = round2(Number(line.amount || 0) - part);
            left = round2(left - part);
          }
          const { source, ...noteLine } = buildMidStayLine({ ...taken, key });
          noteLines.push(noteLine);
        }
        if (noteLines.length === 0) throw midStayError('NOTE_EMPTY', 'La note est vide.');

        // Partially consumed lines are rebuilt so their qty/unitPrice stay coherent with the amount.
        const nextMidLines = [];
        for (const lines of midByKey.values()) {
          for (const line of lines) {
            if (round2(line.amount) <= 0) continue;
            nextMidLines.push(buildMidStayLine({
              label: line.label, unitPrice: Number(line.unitPrice || 0), amount: line.amount, key: line.key,
            }));
          }
        }

        const notes = parseNotes(row.midStaySettledNotes);
        const note = {
          id: nextNoteId(notes),
          paidDate: localTodayIso(),
          paidCash: cash ? 1 : 0,
          total: round2(noteLines.reduce((s, l) => s + Number(l.amount || 0), 0)),
          lines: noteLines,
        };
        notes.push(note);
        writeEndOfStayDetail(reservationId, [...sasLines, ...nextMidLines], notes);
        return note;
      });
      return tx();
    },

    // Inverse move: the note's lines go back to « à percevoir », merged into the remainder line of
    // their key. Cancelling an encaissement never un-sells the prestations (§3.1 rule 3).
    cancelMidStayNote(reservationId, noteId) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const notes = parseNotes(row.midStaySettledNotes);
        const note = notes.find((n) => Number(n.id) === Number(noteId));
        if (!note) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
        // Loop t5 A5-1 (pricing-components rule 23) — money taken online (an app or shop card payment) is given back through the register,
        // never by deleting its note: the line would be asked again and the money recorded nowhere.
        if (notePaidOnlineReason(note)) throw midStayError('NOTE_PAID_ONLINE', notePaidOnlineReason(note));

        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        const midByKey = new Map();
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        }
        for (const line of (note.lines || [])) {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        }
        const nextMidLines = [...midByKey.values()]
          .filter((l) => round2(l.amount) > 0)
          .map((l) => buildMidStayLine(l));

        writeEndOfStayDetail(
          reservationId,
          [...sasLines, ...nextMidLines],
          notes.filter((n) => Number(n.id) !== Number(noteId)),
        );
        return note;
      });
      return tx();
    },

    /**
     * specs/sas/adjustable-complement-amounts.md §3.4 — edit a note of the mid-stay register in place:
     * its amount, its payment date, its CB / caisse-interne mode.
     *
     * The bucket « durant le séjour » is not an amount but a register, so the adjustable unit is the
     * NOTE: `Σ notes` must keep matching what the card shows. Lowering a note therefore does not
     * destroy money — it hands it back to what is still to collect at check-out, exactly the move
     * « annuler la note » already makes. The prestations themselves are never un-sold (rule 26): to
     * really write the money off, the operator offers the line in the departure SAS.
     *
     * @throws {Error} `code` = NOTE_NOT_FOUND | NOTE_AMOUNT_INVALID | END_OF_STAY_SETTLED | NOTE_PAID_ONLINE (amount or means of a note paid online)
     */
    adjustMidStayNote(reservationId, { id, total, paidDate, cash } = {}) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const notes = parseNotes(row.midStaySettledNotes);
        const note = notes.find((n) => Number(n.id) === Number(id));
        if (!note) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
        // Loop t6 A6-2 (guest-app rule 113 a) — a note paid online keeps its amount and its means, as it is never put back to the departure:
        // lowering it asked the guest again for money he paid online, « Caisse interne » took card money off the books. Its date stays editable.
        const paidOnline = notePaidOnlineReason(note);
        const totalChanged = !(total === undefined || total === null || total === '') && round2(total) !== round2(note.total);
        const cashChanged = cash !== undefined && (cash ? 1 : 0) !== (Number(note.paidCash || 0) === 1 ? 1 : 0);
        if (paidOnline && (totalChanged || cashChanged)) throw midStayError('NOTE_PAID_ONLINE', paidOnline);

        if (paidDate !== undefined) note.paidDate = paidDate || note.paidDate;
        if (cash !== undefined) note.paidCash = cash ? 1 : 0;

        // Date / mode only: nothing moves between the note and the remainder.
        if (total === undefined || total === null || total === '') {
          writeEndOfStayDetail(reservationId, parseDetailLines(row.endOfStayComplementDetail), notes);
          return note;
        }

        const nextTotal = round2(total);
        if (!Number.isFinite(nextTotal) || nextTotal <= 0) {
          throw midStayError('NOTE_AMOUNT_INVALID', 'Montant de note invalide. Pour annuler l\'encaissement, supprimez la note.');
        }

        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        // Remaining amount per key, aggregated — same shape `cancelMidStayNote` builds.
        const midByKey = new Map();
        const give = (line) => {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        };
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) give(line);
        // Hand the note's own lines back first: raising a note may legitimately re-take them.
        const noteKeys = [];
        for (const line of (note.lines || [])) {
          const key = line.key || extraLineKey(line);
          if (!noteKeys.includes(key)) noteKeys.push(key);
          give(line);
        }

        const available = round2(noteKeys.reduce((sum, key) => sum + Number((midByKey.get(key) || {}).amount || 0), 0));
        if (nextTotal > round2(available + 0.005)) {
          throw midStayError('NOTE_AMOUNT_INVALID', `Montant supérieur au reste à percevoir sur ces prestations (${historyMoney(available)}).`);
        }

        // Re-consume the new total over the note's own keys, in their original order.
        const noteLines = [];
        let left = nextTotal;
        for (const key of noteKeys) {
          if (left <= 0) break;
          const pool = midByKey.get(key);
          if (!pool || pool.amount <= 0) continue;
          const part = round2(Math.min(pool.amount, left));
          pool.amount = round2(pool.amount - part);
          left = round2(left - part);
          const { source, ...noteLine } = buildMidStayLine({ label: pool.label, unitPrice: pool.unitPrice, amount: part, key });
          noteLines.push(noteLine);
        }
        note.lines = noteLines;
        note.total = round2(noteLines.reduce((sum, l) => sum + Number(l.amount || 0), 0));

        const nextMidLines = [...midByKey.values()]
          .filter((l) => round2(l.amount) > 0)
          .map((l) => buildMidStayLine(l));
        writeEndOfStayDetail(reservationId, [...sasLines, ...nextMidLines], notes);
        return note;
      });
      return tx();
    },

    // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rules 12-14 — the fiche writes the very same
    // marker the arrival SAS recap writes. One column, two entry points, last gesture wins.
    setComplementDeferredToCheckout(reservationId, deferred) {
      persistComplementDeferred(reservationId, deferred);
    },

    // specs/sas/adjustable-complement-amounts.md §3.3 rule 22 — re-run the single write point on the
    // CURRENT lines so the « Ajustement » line is rebuilt. Deliberately without `syncMidStayComplement`'s
    // « already collected » guard: adjusting an amount that was collected wrong is the main use case.
    applyEndOfStayAdjustment(reservationId) {
      const row = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return;
      writeEndOfStayDetail(reservationId, parseDetailLines(row.endOfStayComplementDetail), model.getMidStaySettledNotes(reservationId));
    },

    // specs/sas/adjustable-complement-amounts.md §3.6 rule 36 — the accounting ventilation of an ADJUSTED
    // arrival complement, decided here (by the fiche, at save time) and stored, so the export reads it
    // verbatim instead of deriving it. `autoAmount` is the complement the engine produced BEFORE the
    // adjustment: the postes are those of the auto complement, only their weights move.
    // No adjustment → the column is cleared and the export derives as it always has.
    syncComplementAllocation(reservationId, { autoAmount } = {}) {
      if (!HAS_COMPLEMENT_ALLOCATION || !HAS_COMPLEMENT_OVERRIDES) return null;
      const row = database.prepare('SELECT complementAmountOverride, complementAmount FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.complementAmountOverride == null) {
        database.prepare('UPDATE reservations SET complementAllocation = NULL WHERE id = ?').run(reservationId);
        return null;
      }
      const reservation = model.getByIdWithDetails(reservationId);
      if (!reservation) return null;
      const auto = autoAmount != null ? Number(autoAmount) : Number(row.complementAmount || 0);
      const base = splitComplementByPoste(arrivalComplementDetailFromReservation(reservation).detail, auto);
      const allocation = allocateComplementAdjustment({ target: Number(row.complementAmount || 0), ...base });
      // §3.6 règle 33 — le plancher est une règle serveur, pas une politesse du champ : un ajustement
      // sous `hébergement + taxe` est remonté au plancher AVANT d'être stocké. Sans ça, la somme des
      // postes (bornée, elle) dépasserait le montant stocké et l'écart repartirait dans la ligne de
      // résidu de l'export — précisément ce que la règle 37 interdit.
      if (allocation.floored) {
        database.prepare("UPDATE reservations SET complementAmount = ?, complementAmountOverride = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(allocation.total, allocation.total, reservationId);
      }
      const stored = {
        accommodation: allocation.accommodation,
        options: allocation.options,
        resources: allocation.resources,
        tax: allocation.tax,
        // Le montant que le moteur produisait avant l'ajustement : l'export s'en sert comme
        // dénominateur de son gross-up, pour ne pas re-gonfler une baisse volontaire (§3.6 règle 37).
        auto: round2(auto),
      };
      database.prepare('UPDATE reservations SET complementAllocation = ? WHERE id = ?')
        .run(JSON.stringify(stored), reservationId);
      return allocation;
    },

    // The floor an arrival-complement adjustment may not go under: the tourist tax + the accommodation
    // auto-gap, neither of which an adjustment ever touches (§3.6 rules 32-34). Returned to the client
    // so the field can refuse the value with a reason instead of silently clamping it.
    complementAdjustmentFloor(reservationId, autoAmount) {
      const reservation = model.getByIdWithDetails(reservationId);
      if (!reservation) return null;
      const auto = autoAmount != null ? Number(autoAmount) : Number(reservation.complementAmount || 0);
      const base = splitComplementByPoste(arrivalComplementDetailFromReservation(reservation).detail, auto);
      return { ...base, floor: round2(base.accommodation + base.tax) };
    },

    // Rewrite the mid-stay lines of the end-of-stay complement and re-total it. Frozen once that
    // complement is collected (§3.5 rule 18): an amount already in the till is never re-priced.
    // `midStayLines` = the REMAINDER computed by the engine (what the notes have not collected).
    syncMidStayComplement(reservationId, midStayLines) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return;
      const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementAmount,
                                           endOfStayComplementPaid, endOfStayComplementPaidCash
                                      FROM reservations WHERE id = ?`).get(reservationId);
      if (!row) return;
      if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) return;
      const { detail, amount } = mergeMidStayIntoDetail(row.endOfStayComplementDetail, midStayLines);
      const sameAmount = Math.abs(Number(row.endOfStayComplementAmount || 0) - amount) < 0.005;
      const nextDetail = detail.length ? JSON.stringify(detail) : null;
      if (sameAmount && nextDetail === (row.endOfStayComplementDetail || null)) return;
      // The register is left untouched: only the remainder half of the pair moves here.
      writeEndOfStayDetail(reservationId, detail, model.getMidStaySettledNotes(reservationId));
    },

    /**
     * Per-bucket contribution snapshot for a stay settled at the door — the SAS stay payment and
     * « Encaisser en une fois » (specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 13, revised
     * 2026-08-30; specs/payments/reservation-payment-ledger.md rule 42).
     *
     * Never aborts the commit: on a booking whose stored solde no longer matches today's engine — most
     * OTA stays, a stay priced under an earlier rule — the engine split fails its conservation check,
     * and the bucket then gets the stored-amount split, the fallback every capture path shares. (Leaving
     * it with no split, as before, was NOT the legacy attribution once the acompte had captured: the
     * export takes the per-line path for the whole reservation and booked such a solde entirely on the
     * tourist-tax account — production stay 22224, June 2026.)
     */
    captureStayContribs(reservationId, bucket) {
      const outcome = captureBucketSplit({ db: database, reservation: model.getRow(reservationId), bucket });
      // eslint-disable-next-line no-console
      if (outcome !== 'captured') console.warn(`[sas-stay-payment] ${bucket} of reservation ${reservationId}: ${outcome === 'stored' ? 'split on the stored amounts' : outcome === 'legacy' ? 'left on the stored-money path' : 'no split'}`);
      return outcome === 'captured';
    },

    commitArrivalSas(reservationId, {
      cautionReceived, cautionWaived, complementItems = [],
      breakfastTime, breakfastCoffee, breakfastTea, breakfastChocolate, breakfastMilk,
      breakfastPastries, breakfastCereals, breakfastBread, breakfastNote,
      departureHandoverNote, extinguisherSealOkAtArrival,
      complementSettled, complementPaidCash, complementPending,
      // specs/payments/single-payment-at-check-in.md §3.2 — the guest handed over ONE payment covering the
      // stay AND the complement. INTENT only: the server records which buckets it actually settled
      // and what they came to, so the group can never claim a collection that did not happen.
      groupArrivalPayment,
      // specs/sas/collect-stay-payment-at-check-in.md §3.3 — the SÉJOUR itself settled at the door
      // (a last-minute stay arrives unpaid). Tri-state like the caution: `undefined` = the step never
      // ran → the acompte / solde are left exactly as they are.
      stayPaid, stayPaidCash,
      // specs/sas/sas-upsells-activate-catalogue-option.md §3.1 rule 4 — the two upsells are sent as
      // INTENT (booleans); the server resolves the option + its price. Tri-state, like the caution.
      cleaningAdded, bathLinenAdded,
      // specs/linen/bathrobe-stay-option.md rules 6, 10 — the third upsell and the counts of the two linen ones (people served, units).
      bathrobeAdded, bathrobeCount, bathLinenPersons,
      // specs/sas/sas-breakfast-and-catering-upsell.md §3.3 — the breakfast + « Restauration » prestations
      // sold at check-in, as INTENT: `[{ optionId, occurrences }]` (card option) or
      // `[{ optionId, units }]`. `undefined` = the sale steps never ran → nothing is touched.
      soldOptions,
      // specs/sas/sas-offer-complement-lines.md §3.2 — gestes commerciaux decided on the recap:
      // `offeredExtras` is the authoritative offered set of the PRE-EXISTING in-complement lines,
      // `cleaningOffered` / `bathLinenOffered` bill the upsell 0 € while still activating its option
      // (so the laundry + the linen stock keep counting it), and each `complementItems` entry carries
      // its own `offered` flag.
      offeredExtras, cleaningOffered, bathLinenOffered, bathrobeOffered,
      // specs/plugins/plugins-phase-3c-hourly-resources.md rule 6 — what the plugins' steps write, each a
      // `(db) => void` already validated by the controller. They run inside this transaction, so a
      // throwing one rolls the whole commit back.
      pluginWrites = [],
      // Loop t6 S6-4 — the operator confirmed the trop-perçu of a paid line offered on the recap (409 OVERPAID first).
      forceOverpayment = false,
      // Reception-role-checkin-only rule 18 (loop t8 A8-1) — a reception commit never bills again a paid line whose money is owed back.
      holdOwedLines = false,
    } = {}) {
      // Clamp drink/food counts to non-negative integers (authoritative server-side validation).
      // The SAS controller refuses a bad count first; a direct caller gets a throw, never an Infinity stored
      // (specs/sas/sas-departure-recap-server-side.md rule 30).
      const usableCount = (v) => {
        const n = Number(v) || 0;
        if (!usableNumber(n)) throw Object.assign(new Error('Quantité invalide.'), { status: 400, code: 'INVALID_QUANTITY' });
        return n;
      };
      const clampCount = (v) => (v === undefined ? undefined : Math.max(0, Math.round(usableCount(v))));
      // Bread is counted in baguettes with half steps (specs/sas/sas-breakfast-bread-and-push.md rule 2).
      const clampHalf = (v) => (v === undefined ? undefined : Math.max(0, Math.round(usableCount(v) * 2) / 2));
      // Rules 23, 104, 105 (loop t6 S6-4) — the SAS commit is a save of the stay: a paid line it offers is judged like the fiche and the line API.
      const paidLines = require('../../payments/utils/paidLineJudgment').begin(database, reservationId);
      const tx = database.transaction(() => {
        const today = localTodayIso();
        // specs/sas/sas-arrival-total-server-side.md rule 2 — the plan is read BEFORE any write, by the very
        // function the preview calls; everything below executes it and recomputes nothing.
        const intents = upsellIntentsOf({
          cleaningAdded, cleaningOffered, bathLinenAdded, bathLinenOffered, bathLinenPersons, bathrobeAdded, bathrobeOffered, bathrobeCount,
        });
        const plan = model.planArrivalSas(reservationId, {
          complementItems, cleaningAdded, bathLinenAdded, cleaningOffered, bathLinenOffered, bathLinenPersons, bathrobeAdded, bathrobeOffered, bathrobeCount, soldOptions, offeredExtras,
        }, { withExistingLines: false });
        const billedBefore = billedLinesOf(reservationId);
        const reopened = Boolean(database.prepare('SELECT arrivalSasDoneAt FROM reservations WHERE id = ?').get(reservationId)?.arrivalSasDoneAt);
        // Mark the arrival SAS done (refreshed on every re-commit; the planning button stays a
        // clickable ✓ so the SAS can be re-opened — specs/sas/reopen-completed-sas.md §3 rule 1 & 7).
        database.prepare("UPDATE reservations SET arrivalSasDoneAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?").run(reservationId);

        // Breakfast composition + hour (specs/sas/sas-breakfast-and-handover-note.md). breakfastTime '' /
        // invalid → NULL (= fall back to the option default). Counts default 0 when omitted.
        // Single write path with the fiche (specs/sas/sas-breakfast-time-applies.md §3 rule 2): the hour
        // lands on the reservation AND on the stay's breakfast occurrences, which is what the planning
        // card and the push notice actually read.
        persistBreakfastTime(reservationId, { breakfastTime });
        database.prepare(`UPDATE reservations SET
            breakfastCoffee = ?, breakfastTea = ?, breakfastChocolate = ?, breakfastMilk = ?,
            breakfastPastries = ?, breakfastCereals = ?, breakfastBread = ?, breakfastNote = ?,
            updatedAt = datetime('now') WHERE id = ?`)
          .run(
            clampCount(breakfastCoffee) || 0,
            clampCount(breakfastTea) || 0,
            clampCount(breakfastChocolate) || 0,
            clampCount(breakfastMilk) || 0,
            clampCount(breakfastPastries) || 0,
            clampCount(breakfastCereals) || 0,
            clampHalf(breakfastBread) || 0,
            (breakfastNote && String(breakfastNote).trim()) || null,
            reservationId,
          );

        // Handover note authored at arrival, surfaced at departure. Empty → NULL.
        database.prepare("UPDATE reservations SET departureHandoverNote = ?, updatedAt = datetime('now') WHERE id = ?")
          .run((departureHandoverNote && String(departureHandoverNote).trim()) || null, reservationId);

        // Fire-extinguisher seal baseline at arrival (specs/options/extinguisher-seal-and-repair-amounts.md):
        // default-present (the client sends 1 unless flagged missing). Recorded only; never bills here.
        if (extinguisherSealOkAtArrival !== undefined) {
          database.prepare("UPDATE reservations SET extinguisherSealOkAtArrival = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(extinguisherSealOkAtArrival ? 1 : 0, reservationId);
        }

        // Caution received — faithful, reversible edit (specs/sas/reopen-completed-sas.md §6). `undefined`
        // (the caution step wasn't shown this run) leaves the marker untouched; true sets it (keeping
        // the first date via COALESCE); false clears the marker AND its date.
        if (cautionReceived !== undefined) {
          if (cautionReceived) {
            // specs/payments/caution-live-from-property.md §3 rule 2 — freeze the live property caution into the
            // reservation at the moment of receipt, so the collected amount never moves afterwards.
            // specs/payments/reservation-payment-ledger.md rule 71 (audit R39-DB-L1) — only on that flip: a caution already
            // received is never received again (rule 38), so a stale SAS tab leaves its amount and dates alone.
            // Composed-stay-guest-lifecycle rule 7 — a composed stay freezes the sum of its properties' cautions, not the lead's.
            database.prepare("UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = COALESCE(cautionReceivedDate, ?), cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
              .run(today, cautionDefaultOf(database, reservationId), reservationId);
          } else {
            // specs/payments/reservation-payment-ledger.md rule 14 (audit R38-DB-L1) — as on the PATCH, undoing the receipt
            // undoes the return too: a caution is never « restituée » while « non reçue ».
            database.prepare("UPDATE reservations SET cautionReceived = 0, cautionReceivedDate = NULL, cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
        }

        // « Non » on the caution page (arrival-departure-sas.md rule 31): only while no caution is held.
        if (cautionWaived !== undefined) {
          database.prepare("UPDATE reservations SET cautionWaived = ?, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
            .run(cautionWaived ? 1 : 0, reservationId);
        }

        for (const write of pluginWrites) write(database);

        // Arrival complement — REPLACE the SAS-origin lines (specs/sas/reopen-completed-sas.md §4 rule 4): a re-run changes the rows a prior
        // run of THIS SAS created (sasArrivalOrigin=1) instead of appending, so re-opening never double-counts. A paid complement is frozen.
        const items = plan ? plan.items : [];
        const compRow = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
        // specs/sas/sas-breakfast-and-catering-upsell.md §3.3 — the prestations the two sale steps sold,
        // priced server-side by the plan. `null` = the steps never ran (tri-state, like the upsell
        // booleans) → the reservation's SAS-sold options are left exactly as they are.
        const sales = plan ? plan.sales : null;
        // The ménage / linge de toilette own their own booleans — the generic writer must never
        // remove a row it doesn't manage.
        const upsells = plan ? plan.upsells : model.getSasUpsellOptions(reservationId, upsellCountsOf(intents));
        const upsellOptionIds = upsellIdsOf(upsells);
        // Keys the frozen branch must NOT fold into the arrival baseline (they are mid-stay sales).
        let midStaySaleKeys = [];
        // specs/sas/sas-offer-complement-lines.md rule 12 (loop t9 A9-2) — a collected complement's lines cannot be offered from the SAS: the plan
        // shows them as stored, not offerable, and the commit writes no « Offrir » on them.
        if (compRow && Number(compRow.complementPaid || 0) !== 1) {
          // Rule 90.1 — the very write the plan played and rolled back: the gestes commerciaux on the pre-existing lines
          // (specs/sas/sas-offer-complement-lines.md §3.3), the SAS-origin rows replaced, the complement the engine gives them.
          writeArrivalComplement(reservationId, {
            items, hosted: plan.hosted, sales, upsells, offeredExtras, intents, arithmetic: plan.engineAfter,
          });
        } else if (compRow && (sales || items.length > 0 || anyUpsellDecided(intents)
          || database.prepare('SELECT 1 FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1').get(reservationId))) {
          // The arrival complement is already collected, and a collected complement never moves again
          // (specs/sas/frozen-complement-trusts-client.md). Selling now is therefore a sale made DURING the
          // stay: the option is still written — it has to be prepared, planned and counted — but its
          // money takes the mid-stay route, i.e. the end-of-stay complement, collectable on the spot
          // with a « note » or at check-out (specs/sas/mid-stay-notes.md). Capturing the baseline first is
          // what makes the sale (and only the sale) stand above it. The ménage, the linge de toilette and the custom items
          // (linen pieces, a plugin's supplements) go the same way (rule 35): their rows are written, and only what they
          // bill beyond what the collected complement holds for their key rides the end-of-stay complement (rule 34).
          model.captureArrivalExtrasBaseline(reservationId);
          // Which SAS-origin lines were already there, so a re-run that drops one takes its money back out (the keys are
          // read BEFORE the rows are rewritten).
          const previousKeys = new Set([
            ...sasOptionRowsOf(reservationId).map((r) => r.key),
            ...sasCustomRowsOf(reservationId).map((r) => extraLineKey({ isCustom: true, title: r.description })),
          ].filter(Boolean));
          const after = sasLinesAfter(reservationId, {
            upsells, intents, sales, items,
          });
          const { beyond } = frozenRouting(reservationId, after);
          rewriteSasCustomItems(reservationId, items);
          SAS_UPSELL_NAMES.forEach((name) => applyUpsell(reservationId, upsells[name], intents[name].wanted, intents[name].offered));
          writeSoldOptions(reservationId, sales, upsellOptionIds);
          midStaySaleKeys = [...beyond].filter(([, over]) => over > 0).map(([key]) => key);
          // Merge into the mid-stay lines already stored (a prestation sold on the fiche earlier in
          // the stay keeps its own line verbatim) rather than recomputing the whole split.
          const detailRow = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
          const byKey = new Map();
          for (const line of storedMidStayLines(detailRow && detailRow.endOfStayComplementDetail)) {
            const key = line.key || extraLineKey(line);
            if (key && previousKeys.has(key) && !midStaySaleKeys.includes(key)) continue;
            byKey.set(key || line.label, line);
          }
          after.forEach((line, key) => {
            const over = beyond.get(key);
            if (!(over > 0)) { byKey.delete(key); return; }
            byKey.set(key, buildMidStayLine({ label: line.label, unitPrice: line.unitPrice, amount: over, key }));
          });
          model.syncMidStayComplement(reservationId, [...byKey.values()]);
        }

        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 2 — explicit « Complément encaissé »
        // confirmation on the arrival recap. Tri-state (same contract as the caution): undefined leaves the
        // marker untouched; true marks the arrival complement paid (first date kept via COALESCE); false
        // clears it. A normally-collected complement is thus NOT recalled at departure; a forgotten one
        // stays unpaid and IS recalled.
        // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 5 — the same answer also records
        // WHERE the complement will be collected: « En fin de séjour » (not settled) marks the
        // reservation deferred so every view presents a single end-of-stay complement; settling on
        // the spot clears the marker (fully reversible on a re-open).
        // specs/payments/single-payment-at-check-in.md §3.2 — what THIS commit actually settled, which is what
        // the group is allowed to claim. Filled by the two blocks below, read once at the end.
        const settledByThisCommit = [];
        if (complementSettled !== undefined) {
          if (complementSettled) {
            database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = COALESCE(complementPaidDate, ?), complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(today, complementPaidCash ? 1 : 0, reservationId);
            settledByThisCommit.push('complement');
            stampComplementPaidSplit(database, reservationId);
          } else {
            database.prepare("UPDATE reservations SET complementPaid = 0, complementPaidDate = NULL, complementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
          // `complementPaidAtArrival` mirrors the two stay markers (specs/payments/single-payment-at-check-in.md
          // rule 9): the settlement is the SAS's own, so a re-open may undo it and a fiche edit takes
          // it away. Written apart and guarded — several minimal test schemas have no such column, and
          // the settlement above must not depend on it.
          try {
            database.prepare("UPDATE reservations SET complementPaidAtArrival = ? WHERE id = ?")
              .run(complementSettled ? 1 : 0, reservationId);
          } catch {
            // No marker column here: the complement is settled all the same.
          }
          // specs/sas/arrival-sas-rework.md rule 6 — « En attente » leaves the complement unpaid without moving it to the check-out.
          persistComplementDeferred(reservationId, !complementSettled && complementPending !== true);
        }

        // specs/sas/collect-stay-payment-at-check-in.md §3.3 rules 13-14 — the stay collected at the door.
        // Runs AFTER the complement lines: the contribution capture replays the engine on the stored
        // reservation, and the SAS lines are `inComplement = 1`, so they contribute NULL and leave the
        // acompte / solde conservation invariant alone. A capture that breaks it THROWS, which rolls
        // the whole check-in back rather than booking a half-attributed encaissement.
        if (stayPaid !== undefined) {
          const row = model.getRow(reservationId);
          const buckets = bucketStates(row);
          const targets = [
            {
              key: 'deposit',
              bucket: buckets.deposit,
              cols: ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival'],
              prev: {
                paid: row.depositPaid, cash: row.depositPaidCash, date: row.depositPaidDate, atArrival: row.depositPaidAtArrival,
              },
            },
            {
              key: 'balance',
              bucket: buckets.balance,
              cols: ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'],
              prev: {
                paid: row.balancePaid, cash: row.balancePaidCash, date: row.balancePaidDate, atArrival: row.balancePaidAtArrival,
              },
            },
          ];
          // specs/payments/direct-installments.md rule 36 — a plan is settled by marking its remaining installments paid,
          // by the mode chosen at the door. « Pas maintenant » leaves them as they are.
          if (stayPaid && Number(row.installmentsUnpaidAmount || 0) > 0) {
            const { recordInstallmentPayment } = require('../../payments/utils/installmentPayment');
            const { buildModel: buildInstallmentsModel } = require('../../payments/models/installmentsModel');
            for (const installment of buildInstallmentsModel(database).listFor(reservationId).filter((i) => Number(i.paid) === 0)) {
              recordInstallmentPayment({ db: database, emit: require('../../../plugins/sdk/eventBus').emit }, { installmentId: installment.id, paidDate: today, method: stayPaidCash ? 'cash' : 'card' });
            }
          }
          for (const target of targets) {
            const next = resolveStayPayment({
              bucket: target.bucket, prev: target.prev, stayPaid, stayPaidCash: Boolean(stayPaidCash), today,
            });
            if (!next) continue;
            const was = Number(target.prev.paid || 0) === 1;
            const willBe = next.paid === 1;
            // Re-read the row for the capture: the acompte is settled first in this very loop, and the
            // solde capture is defined as « what the line still owes AFTER its acompte snapshot ».
            // Handing it the pre-loop row makes it claim the whole line and break its own invariant.
            if (!was && willBe) model.captureStayContribs(reservationId, target.key);
            else if (was && !willBe) clearContribsOnUnflip({ db: database, reservationId, bucket: target.key });
            const [paidCol, dateCol, cashCol, markerCol] = target.cols;
            database.prepare(`UPDATE reservations SET ${paidCol} = ?, ${dateCol} = ?, ${cashCol} = ?, ${markerCol} = ?, updatedAt = datetime('now') WHERE id = ?`)
              .run(next.paid, next.date, next.cash, next.atArrival, reservationId);
            if (willBe) settledByThisCommit.push(target.key);
          }
        }

        // specs/payments/single-payment-at-check-in.md §3.2 rules 6-7 — the group. Nothing above changed:
        // every bucket keeps its own amount, its own date and its own accounting. What is added is
        // the sentence « these buckets were one collection », written from what the commit really
        // settled rather than from what the client claimed. Fewer than two buckets settled → no
        // group, and any previous one is dropped (the re-opened SAS that undoes a single payment
        // lands here with an empty list).
        if (groupArrivalPayment !== undefined) {
          const after = model.getRow(reservationId);
          const amountOf = { deposit: 'depositAmount', balance: 'balanceAmount', complement: 'complementAmount' };
          const total = settledByThisCommit.reduce((sum, b) => sum + (Number(after[amountOf[b]]) || 0), 0);
          const json = groupArrivalPayment
            ? serialiseGroup({
              at: today,
              cash: Boolean(stayPaidCash || complementPaidCash),
              total,
              buckets: settledByThisCommit,
            })
            : null;
          try {
            const previous = parseGroup(after.arrivalPaymentGroup);
            database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(json, reservationId);
            // rule 8bis — un SAS re-joué en « Plus tard » retire le paiement unique qu'un passage
            // précédent avait enregistré : ça aussi doit se relire.
            // specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — …et la réduction (ou le
            // pourboire) meurt avec lui. Laissée derrière, elle continuerait à minorer `comptaCollected`
            // et le total du séjour au nom d'une collecte qui n'existe plus.
            if (previous && !json) {
              traceGroupDissolved(database, reservationId, previous, null);
              clearArrivalPaymentAdjustment(database, reservationId);
            }
          } catch {
            // Minimal test schemas without the column: the settlement above still stands.
          }
        }
        // specs/linen/sas-bath-linen-ghost-line.md §3 rules 1-2 — the arrival SAS never writes a billing line
        // into the end-of-stay complement: what the guest takes is the catalogue option activated on the
        // fiche just above. Any line left by the removed « réglé en fin de séjour » flow is dropped here,
        // unconditionally (NOT gated on the bath-linen step being shown — that gate is exactly why a
        // reservation carrying both the option and the ghost line could never repair itself).
        model.dropBathLinenGhostLine(reservationId);

        // specs/sas/arrival-departure-sas.md §3.6 — going all the way through the arrival SAS validates the
        // planning coche AND the dashboard « Prêt » + « Arrivé » (checkInReady is both). Forward-only
        // convenience: completing the SAS means the guest is in; re-committing re-affirms it, and it's
        // never auto-unticked here (the operator can always uncheck it on the planning/dashboard).
        database.prepare("UPDATE reservations SET checkInReady = 1, checkInDone = 1, updatedAt = datetime('now') WHERE id = ?").run(reservationId);

        // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 4 — the SAS runs after the
        // stay started, so its own lines would look like mid-stay sales at the next fiche save. They
        // belong to the ARRIVAL complement (they are already in `complementAmount`), so fold them
        // into the baseline at their current amount. Re-running the SAS re-folds the new amounts.
        // A sale made on a FROZEN complement is the exception: it was routed to the end-of-stay
        // complement just above, so folding its key here would erase it from the mid-stay split.
        const midStayKeySet = new Set(midStaySaleKeys);
        const sasKeys = [
          ...database.prepare('SELECT description FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1')
            .all(reservationId)
            .map((r) => extraLineKey({ isCustom: true, title: r.description })),
          ...sasOptionRowsOf(reservationId).map((r) => r.key),
        ].filter((key) => key && !midStayKeySet.has(key));
        model.addKeysToArrivalExtrasBaseline(reservationId, sasKeys);
        const appended = require('../../catalogue/models/extraSalesModel').stampSasLines(reservationId, new Date().toISOString(), { reopened });
        if (appended.length > 0) {
          model.addHistoryEntry(reservationId, 'update', [{ field: 'sasReopen', label: 'Sas d’arrivée rouvert', from: null, to: `Ajoutée à la réouverture : ${appended.join(', ')}` }]);
        }

        moveFinalPriceBy(reservationId, billedBefore);

        const paidLineRefusal = paidLines.finish({ forced: forceOverpayment === true, holdOwed: holdOwedLines === true, trimSpent: true });
        if (paidLineRefusal) throw Object.assign(new Error(paidLineRefusal.body.error), { refusal: paidLineRefusal });
        return database.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(reservationId).complementAmount;
      });
      const complementAmount = runNamingPaidOffers(tx, reservationId, offeredExtras);
      if (stayPaid || complementSettled) retireSettledLinksOf(database);
      return complementAmount;
    },

    // specs/sas/sas-departure-recap-server-side.md rules 6-9 — the departure SAS sends INTENT: the missing
    // linen by `itemId` + `qty`, the end-of-stay ménage as a yes/no, the stored lines by the key the
    // server issued. Returns the detail lines the planner and the commit take, in the order the commit
    // has always written them (ménage, linen, carried, preserved), each priced HERE from « Facturables »
    // and the property — `{ lineKey, label, qty, unitPrice, amount (real), offered, source?, key? }`.
    // An unknown item or a non-positive quantity is dropped; a key that no longer matches a stored line
    // is ignored, so that line is billed at its real price (rule 9).
    resolveSasDepartureItems(reservationId, {
      missingItems, cleaningCharged, cleaningOffered, storedLines,
    } = {}) {
      const row = database.prepare('SELECT propertyId, endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return [];
      const out = [];
      if (cleaningCharged && !model.isCleaningSoldForReservation(reservationId)) {
        const price = model.getCleaningPriceForProperty(row.propertyId);
        if (price > 0) {
          out.push({
            lineKey: 'depCleaning', label: END_OF_STAY_CLEANING_LABEL, qty: 1, unitPrice: price, amount: price, offered: Boolean(cleaningOffered),
          });
        }
      }
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM linen_priced_items').all(); } catch { priced = []; }
      const byId = new Map(priced.map((i) => [Number(i.id), i]));
      const seen = new Set();
      for (const line of (Array.isArray(missingItems) ? missingItems : [])) {
        const id = Number(line && line.itemId);
        const item = byId.get(id);
        const qty = Math.round(Number(line && line.qty) || 0);
        if (!item || !(qty > 0) || seen.has(id)) continue;
        seen.add(id);
        const unitPrice = round2(item.price);
        const amount = round2(unitPrice * qty);
        if (!(amount > 0)) continue;
        out.push({
          lineKey: `dep:${id}`, label: String(item.label).trim(), qty, unitPrice, amount, offered: Boolean(line.offered),
        });
      }
      const { carried, preserved } = classifyStoredLines(
        parseDetailLines(row.endOfStayComplementDetail),
        new Set(priced.map((i) => String(i.label).trim())),
        END_OF_STAY_CLEANING_LABEL,
      );
      const decisions = new Map((Array.isArray(storedLines) ? storedLines : [])
        .filter((x) => x && x.key)
        .map((x) => [String(x.key), Boolean(x.offered)]));
      for (const { line, key } of [...carried, ...preserved]) {
        const offered = decisions.has(key) ? decisions.get(key) : Number(line.offered || 0) === 1;
        out.push({
          lineKey: key,
          label: line.label,
          qty: Number(line.qty || 1),
          unitPrice: Number(line.unitPrice || 0),
          amount: realOfStoredLine(line),
          ...(line.source ? { source: line.source } : {}),
          ...(line.key ? { key: line.key } : {}),
          offered,
        });
      }
      return out;
    },

    // The re-edit seed of the departure SAS (rule 12): what the stored detail says the operator decided,
    // read by the same classification as the planner. Served whatever `departureSasDoneAt` says: a row
    // stored before that marker existed, or a line written outside the SAS, must come back in the
    // dialog instead of being dropped by the next commit (the planner rebuilds those lines from intent).
    buildDepartureSeed(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      const seed = {
        missingItems: {}, cleaningCharged: false, extinguisherQty: {}, storedKeys: [], offeredKeys: [],
      };
      if (!row) return seed;
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM linen_priced_items').all(); } catch { priced = []; }
      const byLabel = new Map(priced.map((i) => [String(i.label).trim(), i]));
      const { carried, preserved, rebuilt } = classifyStoredLines(
        parseDetailLines(row.endOfStayComplementDetail), new Set(byLabel.keys()), END_OF_STAY_CLEANING_LABEL,
      );
      for (const { line, key } of [...carried, ...preserved]) {
        seed.storedKeys.push(key);
        if (Number(line.offered || 0) === 1) seed.offeredKeys.push(key);
      }
      {
        for (const { line, kind } of rebuilt) {
          const offered = Number(line.offered || 0) === 1;
          if (kind === 'extinguisher') {
            seed.extinguisherQty[String(line.repairKey)] = Math.max(1, Number(line.qty) || 1);
            if (offered) seed.offeredKeys.push(`ext:${String(line.repairKey)}`);
          } else if (kind === 'cleaning') {
            seed.cleaningCharged = !model.isCleaningSoldForReservation(reservationId);
            if (offered && seed.cleaningCharged) seed.offeredKeys.push('depCleaning');
          } else {
            const item = byLabel.get(String(line.label).trim());
            seed.missingItems[item.id] = Number(line.qty) || Math.max(1, Math.round(realOfStoredLine(line) / Number(item.price || 1)));
            if (offered) seed.offeredKeys.push(`dep:${item.id}`);
          }
        }
      }
      if (isRecalled({ amount: row.complementAmount, paid: row.complementPaid })) {
        const keyOf = detailRefKeyOf(reservationId);
        for (const l of model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true }).detail) {
          if (Number(l.offered || 0) === 1 && l.ref) seed.offeredKeys.push(keyOf(l.ref));
        }
      }
      return seed;
    },

    // Loop t6 S6-3 — the re-open seed of the ARRIVAL SAS: the keys of the complement lines already offered, by the recap's own key rule
    // (rule 85: `option:<id>` for an article's first line, `option:<id>:<lineId>` for a later one). The client seeded `option:<id>` for
    // every line, which the commit read as the article's FIRST line: two lines of one article, the second offered, swapped their gesture.
    buildArrivalSeed(reservationId) {
      const keyOf = detailRefKeyOf(reservationId);
      const offeredKeys = [];
      for (const l of model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true }).detail) {
        if (Number(l.offered || 0) === 1 && l.ref) offeredKeys.push(keyOf(l.ref));
      }
      // The SAS's own upsell rows are seeded on their own keys (`cleaning`, `bathLinen`, `bed:`, `kept:`), never as a complement line.
      const ownRows = new Set([
        ...database.prepare(`SELECT ${hasLineId(database, 'reservation_options') ? 'lineId, ' : ''}optionId FROM reservation_options
          WHERE reservationId = ? AND ${HAS_RO_SAS_ARRIVAL_ORIGIN ? 'COALESCE(sasArrivalOrigin, 0) = 1' : '0'}`)
          .all(reservationId).map((x) => keyOf({ kind: 'option', id: x.optionId, lineId: x.lineId })),
        ...database.prepare('SELECT id FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1')
          .all(reservationId).map((x) => `custom:${Number(x.id)}`),
      ]);
      return { offeredKeys: offeredKeys.filter((key) => !ownRows.has(key)) };
    },

    /**
     * The departure SAS plan (specs/sas/sas-departure-recap-server-side.md §3.1): every recap line, the
     * end-of-stay complement and the recalled arrival complement as this run leaves them. PURE READ —
     * the preview calls it on a draft, `commitDepartureSas` calls it at the start of its transaction and
     * writes what it says. One computation, two callers: they cannot diverge.
     *
     * `input` is the commit's own input: `endOfStayComplementDetail` (the resolved lines, real totals in
     * `amount`), `extinguisherSealOkAtDeparture` / `extinguisherCharges` (intent, priced here),
     * `offeredArrivalExtras` (authoritative refs, honoured only while the arrival is recalled).
     * `withLines: false` skips the itemised recalled lines (the commit never renders them).
     */
    planDepartureSas(reservationId, input = {}, { withLines = true, lockOwedPaidLines = false } = {}) {
      const {
        endOfStayComplementDetail = null, extinguisherSealOkAtDeparture, extinguisherCharges, offeredArrivalExtras,
      } = input;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;

      // Rule 3 of defer-arrival-complement-to-checkout.md — a cleaning already sold is never billed again,
      // whatever the caller sends, and a ménage line stored by an earlier run is dropped. Nor on a channel
      // that forbids billing an undone chore (specs/platforms/airbnb-no-checkout-chores.md rules 7–8).
      const cleaningSold = model.isCleaningSoldForReservation(reservationId) || isChoreFreeChannel(row.platform);
      const base = (Array.isArray(endOfStayComplementDetail) ? endOfStayComplementDetail : [])
        .filter((l) => !(cleaningSold && String((l && l.label) || '').trim() === END_OF_STAY_CLEANING_LABEL))
        .map((l) => ({ lineKey: l.lineKey, stored: storeLine(l), carried: Boolean(l.source), extinguisher: false }));
      // Server-priced extinguisher lines: only when the extinguisher is NOT in good condition and a
      // quantity is requested; the price is read from repair_amounts, a 0 € or 0-qty tariff makes no line.
      const extinguisher = [];
      if (extinguisherSealOkAtDeparture !== undefined && !extinguisherSealOkAtDeparture && Array.isArray(extinguisherCharges)) {
        const priceStmt = database.prepare('SELECT label, price FROM repair_amounts WHERE repairKey = ?');
        for (const charge of extinguisherCharges) {
          const repairKey = String((charge && charge.repairKey) || '').trim();
          const qty = Math.max(0, Math.floor(Number(charge && charge.qty) || 0));
          if (!repairKey || qty <= 0) continue;
          const tariff = priceStmt.get(repairKey);
          if (!tariff) continue;
          const unitPrice = Math.max(0, Number(tariff.price) || 0);
          const lineAmount = round2(unitPrice * qty);
          if (lineAmount <= 0) continue;
          extinguisher.push({
            lineKey: `ext:${repairKey}`,
            stored: charge && charge.offered
              ? { repairKey, label: tariff.label, qty, unitPrice, amount: 0, offered: 1, originalAmount: lineAmount }
              : { repairKey, label: tariff.label, qty, amount: lineAmount },
            carried: false,
            extinguisher: true,
            unitPrice,
          });
        }
      }
      const written = [...base, ...extinguisher];
      const detail = written.map((w) => w.stored);

      // The end-of-stay complement, through the very reconciliation the write point runs.
      const kept = written.filter((w) => keepRealLines([w.stored]).length === 1);
      const endOfStayOverride = readEndOfStayOverride(reservationId);
      const reconciled = reconcileEndOfStayLines({ lines: keepRealLines(detail), override: endOfStayOverride });

      const isStoredLine = (w) => String(w.lineKey || '').startsWith('stored:');
      const rank = (w) => {
        if (w.extinguisher) return 2;
        if (w.carried) return 1;
        return isStoredLine(w) ? 3 : 0;
      };
      const groupOf = (w) => {
        if (w.extinguisher) return 'extinguisher';
        return isStoredLine(w) ? 'stored' : 'endOfStay';
      };
      const lineOf = (w) => {
        const real = realOfStoredLine(w.stored);
        const offered = Number(w.stored.offered || 0) === 1;
        return {
          key: w.lineKey || null,
          group: groupOf(w),
          label: w.stored.label,
          qty: Number(w.stored.qty || 1),
          unitPrice: round2(w.unitPrice != null ? w.unitPrice : w.stored.unitPrice),
          real,
          billed: offered ? 0 : real,
          offerable: Boolean(w.lineKey),
          offered,
        };
      };
      const lines = kept
        .map((w, i) => ({ w, i }))
        .sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i)
        .map(({ w }) => lineOf(w));
      const extinguisherTotal = round2(lines.filter((l) => l.group === 'extinguisher').reduce((s, l) => s + l.billed, 0));
      const endOfStayAdjusted = endOfStayOverride != null && round2(reconciled.amount) !== round2(reconciled.real)
        ? { amount: reconciled.amount, engineAmount: reconciled.real } : null;
      // An adjustment with no real line behind it would leave the total on no line at all: it then gets
      // its own, not offerable (rule 24). With real lines the note under the total says it.
      if (endOfStayAdjusted && lines.length === 0 && reconciled.amount > 0) {
        lines.push({
          key: null, group: 'adjustment', label: 'Ajustement', qty: 1, unitPrice: reconciled.amount,
          real: reconciled.amount, billed: reconciled.amount, offerable: false, offered: false,
        });
      }

      // The recalled arrival complement (rule 11): only while something is still owed on it.
      const recalls = isRecalled({ amount: row.complementAmount, paid: row.complementPaid });
      const offeredRefs = recalls && Array.isArray(offeredArrivalExtras) ? offeredArrivalExtras : undefined;
      let recall = null;
      let recalledLines = [];
      let arrivalAdjusted = null;
      if (recalls) {
        const { delta } = planOfferedComplementExtras(reservationId, offeredRefs);
        const override = HAS_COMPLEMENT_OVERRIDES && row.complementAmountOverride != null ? Number(row.complementAmountOverride) : null;
        const after = recalledArrivalAfter({ stored: row.complementAmount, delta, override });
        const keyOf = detailRefKeyOf(reservationId);
        const wanted = offeredRefs
          ? new Set(offeredRefs.filter((x) => x && x.kind && x.id != null).map(keyOf))
          : null;
        if (withLines) {
          // Rule 108 (loop t7 D7-1) — the recalled line whose money a refund gave back stays offered, no toggle.
          const refundedKeys = HAS_MID_STAY_NOTES
            ? new Set(require('../../payments/utils/paidLineJudgment').refundedLoweredLines(database, reservationId).map((line) => line.key)) : new Set();
          // Reception-role-checkin-only rule 18 (loop t8 A8-1) — for reception, a recalled paid line whose money is owed back stays offered too.
          if (lockOwedPaidLines && HAS_MID_STAY_NOTES) {
            for (const key of Object.keys(require('../../payments/utils/paidLineJudgment').owedBackByKey(database, reservationId))) refundedKeys.add(key);
          }
          const refundedRef = (ref) => Boolean(ref && ref.lineId != null && refundedKeys.size
            && refundedKeys.has(ref.kind === 'custom' ? null : require('../../catalogue/models/extraSalesModel').keyOfLine(reservationId, ref.kind, ref.lineId)));
          recalledLines = model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true }).detail.map((l) => {
            const key = l.ref ? keyOf(l.ref) : null;
            const real = realOfStoredLine(l);
            const offered = Boolean(key) && (wanted ? wanted.has(key) : Number(l.offered || 0) === 1);
            return {
              key,
              group: 'recalled',
              label: l.label,
              qty: Number(l.qty || 1),
              unitPrice: round2(l.unitPrice),
              real,
              billed: key ? (offered ? 0 : real) : round2(l.amount),
              offerable: Boolean(key),
              offered,
              ...(Number(l.offered || 0) === 1 && refundedRef(l.ref) ? { offerLocked: true } : {}),
            };
          });
        }
        recall = { shown: true, framing: lines.length > 0 ? 'merged' : 'alone', total: after.total };
        if (after.adjusted) arrivalAdjusted = { amount: after.total, engineAmount: after.engineAmount };
      }
      const paid = Number(row.endOfStayComplementPaid || 0) === 1;
      return {
        detail,
        offeredRefs,
        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 11 (audit R26 H1) — collected outside this SAS and raised by
        // this run: the controller refuses it, nothing claims the rise otherwise.
        raisesCollectedEndOfStay: endOfStayCollectedElsewhere(row)
          && round2(reconciled.amount) > round2(Number(row.endOfStayComplementAmount || 0)),
        lines: [...lines, ...recalledLines],
        endOfStayTotal: reconciled.amount,
        extinguisherTotal,
        recall,
        grandTotal: round2(reconciled.amount + (recall ? recall.total : 0)),
        endOfStayPaid: paid
          ? { date: row.endOfStayComplementPaidDate || null, cash: Number(row.endOfStayComplementPaidCash || 0) === 1 }
          : null,
        midStaySettled: round2(model.getMidStaySettledNotes(reservationId).reduce((s, n) => s + (Number(n && n.total) || 0), 0)),
        adjusted: endOfStayAdjusted || arrivalAdjusted ? { endOfStay: endOfStayAdjusted, arrival: arrivalAdjusted } : null,
      };
    },

    // Single commit for the departure SAS: caution return + the dedicated end-of-stay complement. It
    // EXECUTES `planDepartureSas` (specs/sas/sas-departure-recap-server-side.md rule 2): the lines, their
    // pricing and the offered netting come from the plan, this method only writes. The extinguisher
    // charge is priced there too (specs/options/extinguisher-seal-and-repair-amounts.md §3.2) and the stored
    // amount is the authoritative sum of every line (no client-supplied total is trusted).
    commitDepartureSas(reservationId, {
      cautionReturned, endOfStayComplementDetail = null, extinguisherSealOkAtDeparture, extinguisherCharges,
      complementsSettled, complementsPaidCash,
      // specs/sas/sas-offer-complement-lines.md §3.2 rule 6 — the arrival complement is collected at the
      // door when it was never settled, so its lines are offerable here too. Authoritative set, same
      // contract as the arrival `offeredExtras` (every in-complement line is addressable at check-out,
      // including the ones the arrival SAS wrote).
      offeredArrivalExtras,
      forceOverpayment = false,
      holdOwedLines = false,
    } = {}) {
      const paidLines = require('../../payments/utils/paidLineJudgment').begin(database, reservationId);
      const tx = database.transaction(() => {
        const today = localTodayIso();
        const plan = model.planDepartureSas(reservationId, {
          endOfStayComplementDetail, extinguisherSealOkAtDeparture, extinguisherCharges, offeredArrivalExtras,
        }, { withLines: false });
        // specs/sas/sas-offer-complement-lines.md §3.2 rule 6.ter — the check-out recap only RECALLS the
        // arrival complement when something is still owed on it; when it is not recalled, the recap
        // rendered no arrival line, so it holds no authority over their `offered` flags (the plan
        // hands back no refs then). Taken literally an empty set billed back every offered line — and an
        // arrival complement made entirely of gestes commerciaux sums to 0 €, which is exactly the case
        // where it is not recalled.
        const billedBeforeGifts = billedLinesOf(reservationId);
        applyOfferedComplementExtras(reservationId, plan.offeredRefs);
        moveFinalPriceBy(reservationId, billedBeforeGifts);
        // Mark the departure SAS done (refreshed on every re-commit; the planning button stays a
        // clickable ✓ so the SAS can be re-opened — specs/sas/reopen-completed-sas.md §3 rule 1 & 7).
        database.prepare("UPDATE reservations SET departureSasDoneAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?").run(reservationId);
        // Caution returned — faithful, reversible edit (specs/sas/reopen-completed-sas.md §6). Same
        // undefined / set / clear contract as the arrival caution.
        if (cautionReturned !== undefined) {
          if (cautionReturned) {
            // Rule 75 — a return date that precedes the receipt (a stale one a fiche save left without the tick) is replaced by today.
            database.prepare(`UPDATE reservations SET cautionReturned = 1,
                cautionReturnedDate = CASE WHEN cautionReturnedDate IS NULL OR cautionReturnedDate = ''
                  OR (cautionReceivedDate IS NOT NULL AND cautionReceivedDate != '' AND cautionReturnedDate < cautionReceivedDate)
                  THEN ? ELSE cautionReturnedDate END,
                updatedAt = datetime('now') WHERE id = ?`)
              .run(today, reservationId);
          } else {
            database.prepare("UPDATE reservations SET cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
        }
        // specs/sas/adjustable-complement-amounts.md §3.3 rule 20 — through the single write point, so a
        // re-run of the departure SAS re-applies the operator's adjustment instead of erasing it.
        const amount = writeEndOfStayDetail(reservationId, plan.detail, model.getMidStaySettledNotes(reservationId), { asLines: true });

        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rules 4-5 — « Compléments encaissés »
        // confirmation on the departure recap. Tri-state (same contract as the caution). When ON, mark
        // paid WHATEVER has a positive amount, at the checkout moment:
        //   - the end-of-stay complement (when amount > 0);
        //   - the RECALLED arrival complement (when it's still unsettled: amount > 0 AND complementPaid = 0).
        // The two amounts stay SEPARATE in the DB (the tourist tax keeps its 46710000 routing). When OFF,
        // clear the end-of-stay marker (its own field). The arrival recall is mark-only here — an
        // over-collected arrival complement is reverted on the fiche (it can't be told apart from a
        // check-in collection without extra state).
        if (complementsSettled !== undefined) {
          const cash = complementsPaidCash ? 1 : 0;
          if (complementsSettled) {
            // « C'est nous qui l'avons encaissé » se mesure sur la TRANSITION, pas sur l'état final :
            // re-valider un départ sur un complément déjà réglé à la porte ne nous en rend pas
            // propriétaires, sinon le passage suivant se croirait autorisé à le dé-payer et on
            // retomberait sur le bug d'un cran plus loin (vu au test de bout en bout, 2026-08-31).
            // Rule 10 (audit R25-A1) — réglé ailleurs, il n'est pas re-tamponné non plus : sa caisse
            // interne reste celle de qui l'a encaissé.
            const was = database.prepare('SELECT endOfStayComplementPaid AS p FROM reservations WHERE id = ?').get(reservationId);
            const paidBefore = Number(was?.p || 0) === 1;
            if (amount > 0 && (!paidBefore || settledByThisSas(database, reservationId))) {
              database.prepare("UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidDate = COALESCE(endOfStayComplementPaidDate, ?), endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
                .run(today, cash, reservationId);
              if (!paidBefore) markEndOfStayPaidAtDeparture(database, reservationId, 1);
            }
            const arr = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
            if (arr && Number(arr.complementAmount || 0) > 0 && Number(arr.complementPaid || 0) === 0) {
              database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = COALESCE(complementPaidDate, ?), complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
                .run(today, cash, reservationId);
              stampComplementPaidSplit(database, reservationId);
            }
          } else if (settledByThisSas(database, reservationId)) {
            // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — « pas maintenant » ne
            // défait QUE ce que ce SAS a encaissé. Le complément de fin de séjour peut avoir été réglé
            // à la porte, dans le paiement unique de l'arrivée : le dé-payer ici effaçait de l'argent
            // réellement encaissé et laissait le groupe promettre une collecte dont une moitié était
            // redevenue due (constaté en production sur la réservation 22281, rejoué à l'identique en
            // dev le 2026-08-31).
            database.prepare("UPDATE reservations SET endOfStayComplementPaid = 0, endOfStayComplementPaidDate = NULL, endOfStayComplementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
            markEndOfStayPaidAtDeparture(database, reservationId, 0);
          }
        }
        // Extinguisher condition at departure (1 = bon état, 0 = pas bon état). The bill rides the detail.
        if (extinguisherSealOkAtDeparture !== undefined) {
          database.prepare("UPDATE reservations SET extinguisherSealOkAtDeparture = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(extinguisherSealOkAtDeparture ? 1 : 0, reservationId);
        }

        // specs/sas/arrival-departure-sas.md §3.6 — going all the way through the departure SAS validates the
        // planning coche = dashboard « Parti » (checkOutDone). Same forward-only, never-auto-untick rule
        // as the arrival flags above.
        database.prepare("UPDATE reservations SET checkOutDone = 1, updatedAt = datetime('now') WHERE id = ?").run(reservationId);
        const paidLineRefusal = paidLines.finish({ forced: forceOverpayment === true, holdOwed: holdOwedLines === true, trimSpent: true });
        if (paidLineRefusal) throw Object.assign(new Error(paidLineRefusal.body.error), { refusal: paidLineRefusal });
      });
      runNamingPaidOffers(tx, reservationId, offeredArrivalExtras);
    },
  };

  // specs/payments/mixed-method-payments.md — a settlement never outlives the payment it described: every write that
  // can take a payment back (a bucket released, a group undone or dissolved, a note cancelled, a SAS
  // re-committed, the fiche saved) drops the settlements whose target is no longer paid and refreshes the
  // stay's split aggregates.
  const settlements = require('../../payments/models/paymentSettlementsModel').buildModel(database);
  for (const name of ['releaseStayBucket', 'releaseEndOfStayBucket', 'releaseComplementBucket', 'releaseArrivalPaymentGroup',
    'settleArrivalBuckets', 'cancelMidStayNote', 'commitArrivalSas', 'commitDepartureSas', 'updateReservation']) {
    const original = model[name];
    if (typeof original !== 'function') continue;
    model[name] = function keepingSettlementsInStep(...args) {
      const out = original.apply(this, args);
      settlements.sync(args[0]);
      return out;
    };
  }

  return model;
}

// Rule 90.1 — the arrival complement the engine gives a stored stay, before the operator's adjustment (the writer re-applies it): the stay
// priced exactly as its fiche's save prices it (`quoteStoredReservation`), without the save's judgement of the stay's shape — a stay sold
// under a minimum it no longer meets still checks in.
function engineArrivalComplement(reservationId) {
  const { quoteStoredReservation } = require('../utils/storedReservationQuote');
  const quote = quoteStoredReservation(db, defaultModel.getRow(Number(reservationId)));
  if (!quote || quote.error) {
    throw Object.assign(new Error((quote && quote.error) || 'Complément d’arrivée non calculable.'), { status: 409, code: 'ARRIVAL_COMPLEMENT_UNPRICED' });
  }
  return Number(quote.complementAmountAuto || 0);
}

const defaultModel = createReservationsModel(db, { arrivalComplementEngine: engineArrivalComplement });
defaultModel.create = createReservationsModel;
defaultModel.__test = { deriveCommissionAmount, arrivalComplementDetailFromReservation, resolveEffectiveCaution };

module.exports = defaultModel;
