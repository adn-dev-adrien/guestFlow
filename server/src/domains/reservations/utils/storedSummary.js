/**
 * The pricing summary of a STORED reservation, shaped like the live quote so the fiche renders it with
 * the very component that renders the quote (specs/payments/reservation-payment-ledger.md rules 44-45, 50-52).
 *
 * Every amount and date is the one saved on the fiche; the lines (options, custom options, resources)
 * are the saved rows, with the flags the summary needs to word them. What a fresh engine run would add
 * is left out on purpose: nothing from today's calculation is printed next to a stored total.
 *
 * Pure but for the reads it is handed (`db`, the settings VAT rate): the controller owns the caller.
 */

const paymentsPort = require('../ports/payments');
const { summaryCascade, storedWithheldTax } = require('../../pricing/utils/quoteHeadline');
const { installmentLabel } = require('../../pricing/utils/installmentPlan');
const { isPlatformCollectingTouristTax, isTouristTaxRemittedByOwner } = require('../../pricing/utils/pricing');
const { saleChannel } = require('../../catalogue/utils/saleChannel');
const { splitTtc } = require('../../pricing/utils/pricing/vat');
const { vatByRateOfSingleRate } = require('../../pricing/utils/vatRecap');
const { totalCommission: platformTotalCommission } = require('../../pricing/utils/pricing/platformPayment');
const { displayCountOf } = require('./typedCounts');
const { parseTariff } = require('./complementGapBasis');
const { extraGuestFactsOf } = require('../../catalogue/utils/complementGapLines');
const { accommodationDetailOf } = require('../../pricing/utils/accommodationDetail');
const { isComplementDeferred } = require('./checkoutComplement');
const { storedStayDiscount, netStayDiscountLines } = require('../../pricing/utils/stayDiscountStored');
const { stayDiscountOf } = require('../../pricing/utils/stayDiscountInput');
const { stayDiscountDisplayLabel } = require('../../pricing/utils/pricing/discounts');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { extraLineKey } = require('../../pricing/utils/pricing/storedLines');
const { notDepartureCharge } = require('./departureChargeLines');
const { lineRef } = require('../../pricing/utils/pricing/lineKeys');
const lineRefsByKey = (...args) => paymentsPort.lineRefsByKey(...args);
const taxRoutedToComplement = (...args) => paymentsPort.taxRoutedToComplement(...args);
const { computeTaxTtcForKind } = require('../../pricing/utils/legacyBucketSplit');
const { coverageOf } = require('../../pricing/utils/paymentCoverage');
const { methodLabel } = require('../../pricing/utils/paymentTenders');
const storedSummaryModel = require('../models/storedSummaryModel');
const storedSummaryReadsModel = require('../models/storedSummaryReadsModel');
const flag = (v) => Number(v || 0) === 1;
const lineRefOf = (table, lineId) => (lineId == null ? null : lineRef(table, lineId));

// The stay discount as the quote words it (`quote.stayDiscount`), from the columns the save wrote.
function storedStayDiscountLine(row, amount) {
  const request = stayDiscountOf(row) || {};
  return {
    mode: request.mode || null,
    value: request.value == null ? null : request.value,
    label: request.label || null,
    displayLabel: stayDiscountDisplayLabel({ mode: request.mode, value: request.value, label: request.label }),
    amount,
  };
}

// An offered line is saved at 0: its real price is what the unit price and the billed units make. A line
// that is NOT offered is exactly what was saved, a free one (0 €) included.
function realPrice(line, offered) {
  if (!offered || Number(line.totalPrice) > 0) return round2(line.totalPrice);
  return round2(Number(line.unitPrice || 0) * Number(line.billedUnits || 0));
}

// What is due on a stored line: its catalogue amount less its own discount (pricing-components rule 39) and the legacy stay-discount share it carries (rule 16),
// as the allocations file it (fiche-payment-coverage rule 13). An offered line is due nothing.
function dueOf(line, offered, gross) {
  if (offered) return 0;
  return round2(Math.max(0, gross - (Math.max(0, Number(line.discountCents) || 0) + Math.max(0, Number(line.stayDiscountShareCents) || 0)) / 100));
}

function storedOptionLines(db, row) {
  const defaultOffered = new Set(
    storedSummaryReadsModel.listPropertyOptionDefaultsByPropertyIdAndOffered(db, row.propertyId)
      .map((r) => Number(r.optionId)),
  );
  const options = storedSummaryReadsModel.listReservationOptionsByReservationId(db, row.id).map((r) => {
    const offered = flag(r.offered);
    const real = realPrice(r, offered);
    return {
      optionId: Number(r.optionId),
      title: r.title || '',
      quantity: Number(r.quantity || 1),
      displayCount: displayCountOf(r, row, { isCard: Boolean(r.isCard), isInsurance: Boolean(r.isInsurance) }),
      unitPrice: Number(r.unitPrice || 0),
      billedUnits: Number(r.billedUnits || 0),
      priceType: r.priceType,
      originalTotalPrice: real,
      totalPrice: dueOf(r, offered, real),
      offered,
      includedInRate: offered && defaultOffered.has(Number(r.optionId)),
      inComplement: flag(r.inComplement) ? 1 : 0,
      collectAt: r.collectAt || null,
      acompteContribTtc: r.acompteContribTtc,
      soldeContribTtc: r.soldeContribTtc,
      lineRef: lineRefOf('reservation_options', r.lineId),
    };
  });
  const customs = storedSummaryReadsModel.listReservationCustomOptionsByReservationId(db, notDepartureCharge(db), row.id).map((r) => {
    const offered = flag(r.offered);
    return {
      isCustom: true,
      customOptionId: Number(r.id),
      customKey: `custom_${r.id}`,
      key: extraLineKey({ isCustom: true, title: r.description }),
      title: r.description,
      quantity: 1,
      unitPrice: round2(r.amount),
      billedUnits: 1,
      priceType: 'per_stay',
      originalTotalPrice: round2(r.amount),
      totalPrice: dueOf(r, offered, round2(r.amount)),
      offered,
      inComplement: flag(r.inComplement) ? 1 : 0,
      collectAt: r.collectAt || null,
      acompteContribTtc: r.acompteContribTtc,
      soldeContribTtc: r.soldeContribTtc,
      lineRef: lineRefOf('reservation_custom_options', r.lineId),
    };
  });
  return [...options, ...customs];
}

function storedResourceLines(db, row) {
  return storedSummaryReadsModel.listReservationResourcesByReservationId(db, row.id).map((r) => {
    const offered = flag(r.offered);
    const real = realPrice(r, offered);
    return {
      resourceId: Number(r.resourceId),
      name: r.name || '',
      quantity: Number(r.quantity || 1),
      unitPrice: Number(r.unitPrice || 0),
      billedUnits: Number(r.billedUnits || 0),
      priceType: r.priceType,
      originalTotalPrice: real,
      totalPrice: dueOf(r, offered, real),
      offered,
      inComplement: flag(r.inComplement) ? 1 : 0,
      collectAt: r.collectAt || null,
      acompteContribTtc: r.acompteContribTtc,
      soldeContribTtc: r.soldeContribTtc,
      lineRef: lineRefOf('reservation_resources', r.lineId),
    };
  });
}

/**
 * The saved nights, or `[]` when they no longer add up to the saved price of the nights (`totalPrice`, as the
 * live card compares them): « Détail » is then not offered.
 */
function storedNightlyBreakdown(db, row, nightsTotal) {
  const nights = storedSummaryReadsModel.listReservationNightsByReservationId(db, row.id)
    .map((n, index) => ({
      date: n.date, nightNumber: index + 1, pricingMode: n.pricingMode, seasonLabel: n.seasonLabel, price: round2(n.price),
    }));
  const sum = round2(nights.reduce((total, n) => total + n.price, 0));
  return nights.length > 0 && Math.abs(sum - nightsTotal) <= 0.01 ? nights : [];
}

// specs/payments/fiche-payment-coverage.md rule 13 — how a stay's payment is named: the bucket it settled, or the methods of the settlement that took it.
const PAYMENT_WORDS = Object.freeze({
  'bucket:deposit': 'Acompte', 'bucket:balance': 'Solde', 'bucket:complement': 'Complément d’arrivée', 'bucket:endOfStay': 'Complément de fin de séjour',
});
const WHOLE_STAY = 'Séjour entier';
const TOURIST_TAX = 'Taxe de séjour';

function paymentWords(db, row) {
  const settlements = new Map();
  for (const r of storedSummaryReadsModel.listPaymentSettlementsByReservationId(db, row.id)) {
    settlements.set(String(r.id), [...(settlements.get(String(r.id)) || []), methodLabel(r.method)]);
  }
  const planRows = storedSummaryReadsModel.listReservationInstallmentsByReservationId(db, row.id);
  const plan = new Map(planRows.map((r) => [String(r.id), r.number]));
  return (key) => {
    if (PAYMENT_WORDS[key]) return PAYMENT_WORDS[key];
    const [kind, id] = key.split(':');
    if (kind === 'settlement') return [...new Set(settlements.get(id) || [])].join(' + ') || 'Règlement';
    if (kind === 'note') return 'Note du séjour';
    if (kind === 'installment') return plan.size > 1 && plan.has(id) ? installmentLabel(plan.get(id), plan.size, { stay: row }) : 'Échéance';
    return 'Paiement';
  };
}

// Rule 13 — the moment a payment settled decides which lines it can pay for the display: the acompte, the solde and an instalment pay what is collected before the arrival,
// the arrival complement and the end of stay pay the lines forced to the complement.
const PRE_KINDS = new Set(['deposit', 'balance', 'installment']);
const COMPLEMENT_KINDS = new Set(['complement', 'endOfStayComplement', 'endOfStay']);
const END_OF_STAY_KINDS = new Set(['endOfStayComplement', 'endOfStay']);
const BUCKET_KEY = { 'bucket:deposit': 'deposit', 'bucket:balance': 'balance', 'bucket:complement': 'complement', 'bucket:endOfStay': 'endOfStay' };
function poolOfKinds(kinds) {
  const list = [...kinds];
  if (list.length && list.every((kind) => PRE_KINDS.has(kind))) return 'pre';
  if (list.length && list.every((kind) => COMPLEMENT_KINDS.has(kind))) return list.some((kind) => END_OF_STAY_KINDS.has(kind)) ? 'endOfStay' : 'complement';
  return 'any';
}

/**
 * What the money filed on no line is made of besides the stay's lines (fiche-payment-coverage rule 13):
 *  - `outsideKeys`: the payments that are not stay money (a mid-stay note, settled by methods or by a stay-level `note:` row): they never pay a stay line;
 *  - `poolOf(paymentKey)`: the moment the payment settled, `pre` / `complement` / `endOfStay` / `any` (a settlement of mixed moments, an unknown key);
 *  - `taxCents`: `{ pre, complement, endOfStay, any }`, the tourist tax a live settlement or a paid installment carries inside its money filed on no line (it files whole, tax included):
 *    `coverageOf` takes it off its pool first, so the tax share never reads as an option or a resource paid.
 * A settlement's tax share is its parts' (`computeTaxTtcForKind`), an installment's is the one frozen on it (`paidSplit`, else computed).
 */
function unfiledMoneyOf(db, row, allocations) {
  const nullRows = allocations.filter((a) => a.lineRef == null && a.amountCents > 0 && a.paymentKey);
  const outsideKeys = new Set(nullRows.filter((a) => /^note:/.test(a.paymentKey)).map((a) => a.paymentKey));
  const ids = [...new Set(nullRows.filter((a) => /^settlement:/.test(a.paymentKey)).map((a) => String(a.paymentKey).split(':')[1]))];
  const pools = new Map();
  const poolOf = (key) => pools.get(key) || (BUCKET_KEY[key] ? poolOfKinds([BUCKET_KEY[key]]) : /^installment:/.test(key) ? 'pre' : 'any');
  const none = { outsideKeys, poolOf, taxCents: { pre: 0, complement: 0, endOfStay: 0, any: 0 } };
  let settlements = [];
  if (ids.length) {
    try {
      settlements = storedSummaryModel.listPaymentSettlementsByReservationIdAndId(db, ids.map(() => '?').join(','), row.id, ...ids);
    } catch { return none; }
  }
  const kindsByPool = { pre: new Set(), complement: new Set(), endOfStay: new Set(), any: new Set() };
  const installmentTax = new Map();
  const unfiledOf = (keys) => nullRows.filter((a) => keys.includes(a.paymentKey)).reduce((sum, a) => sum + a.amountCents, 0);
  const installmentKeys = new Map();
  for (const settlement of settlements) {
    if (settlement.targetKind === 'midStayNote') { outsideKeys.add(`settlement:${settlement.id}`); continue; }
    if (settlement.targetKind === 'installment') {
      installmentKeys.set(String(settlement.targetKey), [...(installmentKeys.get(String(settlement.targetKey)) || []), `settlement:${settlement.id}`]);
      pools.set(`settlement:${settlement.id}`, 'pre');
      continue;
    }
    let kinds = [];
    try { kinds = (JSON.parse(settlement.parts) || []).map((part) => part.kind); } catch { /* unreadable parts carry no tax share */ }
    const pool = poolOfKinds(kinds);
    pools.set(`settlement:${settlement.id}`, pool);
    kinds.forEach((kind) => kindsByPool[pool].add(kind));
  }
  for (const a of nullRows) {
    const m = /^installment:(.+)$/.exec(a.paymentKey);
    if (m) installmentKeys.set(m[1], [...(installmentKeys.get(m[1]) || []), a.paymentKey]);
  }
  if (installmentKeys.size) {
    // Required here: installmentPaidSplit reads from touristTaxFreeze, which this module's callers already load.
    const computeInstallmentPaidSplit = (...args) => paymentsPort.computeInstallmentPaidSplit(...args);
    const parsePaidSplit = (...args) => paymentsPort.parsePaidSplit(...args);
    for (const [id, keys] of installmentKeys) {
      let split = null;
      try {
        const stored = storedSummaryModel.findReservationInstallmentsByIdAndReservationId(db, Number(id), row.id);
        if (stored) split = parsePaidSplit(stored.paidSplit) || computeInstallmentPaidSplit(db, Number(id));
      } catch { /* an installment that cannot be read carries no tax share */ }
      installmentTax.set(id, Math.min(Math.max(0, Number(split && split.taxCents) || 0), unfiledOf(keys)));
    }
  }
  const routed = taxRoutedToComplement(db, row);
  let room = Math.round(Number(row.touristTaxTotal || 0) * 100);
  const taxCents = { pre: 0, complement: 0, endOfStay: 0, any: 0 };
  for (const pool of ['pre', 'complement', 'endOfStay', 'any']) {
    const settled = Math.round([...kindsByPool[pool]].reduce((sum, kind) => sum + computeTaxTtcForKind(row, kind, routed, 0), 0) * 100);
    taxCents[pool] = Math.max(0, Math.min(settled, room));
    room -= taxCents[pool];
  }
  taxCents.pre += [...installmentTax.values()].reduce((sum, c) => sum + c, 0);
  return { outsideKeys, poolOf, taxCents };
}

/**
 * Rule 13 — what each payment paid, line by line, from the stay's `payment_allocations`: `lines` is `[{ ref, totalCents, offered }]` (the lines the summary draws, named by their
 * `lineRef`), the answer `{ byRef: Map<ref, coverage>, payments }` — the payments oldest first, each named by its own words (« Solde », « Échéance », the methods of a settlement); money filed on the stay as a whole (no `lineRef`) is a payment of its own with `scope` « Séjour entier », and money filed only on the tourist-tax line has `scope` « Taxe de séjour ».
 * Nothing is written.
 */
function coverageForLines({ db, row, lines, onlyChosenUnfiled = false }) {
  const words = paymentWords(db, row);
  // `onlyChosenUnfiled` (the line facts): of the money filed on no line, only a settlement's and an instalment's is a line's; a bucket mark that filed no line (an over-collected stay) stays excess.
  const kept = onlyChosenUnfiled
    ? safeAllocations(db, row.id).filter((alloc) => alloc.lineRef != null || /^(settlement|installment):/.test(String(alloc.paymentRef || '')))
    : safeAllocations(db, row.id);
  const allocations = kept.map((alloc) => {
    const key = alloc.paymentRef ? String(alloc.paymentRef).replace(/:caisse$/, '') : null;
    return {
      lineRef: alloc.lineRef, amountCents: Number(alloc.amountCents), paymentKey: alloc.kind === 'payment' ? key : null, label: key ? words(key) : null, paidAt: alloc.at ? String(alloc.at).slice(0, 10) : null,
    };
  });
  const touristTax = lineRefsByKey(db, row.id).get('touristTax');
  const unfiled = unfiledMoneyOf(db, row, allocations);
  // Rule 15b — the tourist tax collected beyond what the stay declares now (a party corrected after the money was taken) is no tax's: the next entry netted it (« Reste à payer » says so),
  // so it pays the lines still open, like any money beyond its own lines. Only a payment's rows count: a refund of the tax never lowers it (rule 12).
  const taxHeld = touristTax ? allocations.filter((a) => a.lineRef === touristTax && a.paymentKey).reduce((sum, a) => sum + a.amountCents, 0) : 0;
  const taxSurplusCents = touristTax ? Math.max(0, taxHeld - Math.round(Number(row.touristTaxTotal || 0) * 100)) : 0;
  const result = coverageOf({
    lines, allocations: allocations.map((a) => (unfiled.outsideKeys.has(a.paymentKey) ? { ...a, outsideStay: true } : { ...a, pool: unfiled.poolOf(a.paymentKey) })), unfiledFirstCents: unfiled.taxCents, wholeScope: WHOLE_STAY, scopes: new Map(touristTax ? [[touristTax, TOURIST_TAX]] : []), surplusCents: taxSurplusCents,
  });
  return { byRef: result.byLine, payments: result.payments };
}

/**
 * The stored summary's coverage: the accommodation (its stay line), the options, custom options and resources, each by its own `lineRef`.
 * `accommodationCents` and the lines are the rows as SOLD; a line's total here is its revenue net of its share of the stored stay discount
 * (the amount `payment_allocations` file for it, fiche-payment-coverage rule 13), so a settled stay never reads partly paid.
 */
function stayCoverage({ db, row, optionLines, resourceLines, accommodationCents, onlyChosenUnfiled = false }) {
  // The line facts keep a place for the lodging even on a stay that stores no stay line: money pooled by the plan pays it first, never the options.
  const accommodation = lineRefsByKey(db, row.id).get('accommodation') || (onlyChosenUnfiled ? 'accommodation' : null);
  const discount = storedStayDiscount(row);
  // A line collected at departure (sold during the stay) is due its full price at the end of stay — the stay discount lives wholly in the pre-arrival money, as it does for a line forced to
  // the complement — so it carries no share; what no line can carry goes back to the accommodation.
  const shareable = (line) => (line.collectAt === 'departure' ? { ...line, inComplement: 1 } : line);
  const netOf = (lines, shareCents) => {
    const net = netStayDiscountLines(lines.map(shareable), shareCents);
    return lines.map((line, i) => ({ ...line, totalPrice: net[i].totalPrice }));
  };
  const netOptions = discount ? netOf(optionLines, discount.optionsCents) : optionLines;
  const netResources = discount ? netOf(resourceLines, discount.resourcesCents) : resourceLines;
  const takenOff = (gross, net) => Math.round(gross.reduce((sum, line, i) => sum + Number(line.totalPrice || 0) - Number(net[i].totalPrice || 0), 0) * 100);
  const uncarried = discount ? Math.max(0, discount.optionsCents + discount.resourcesCents - takenOff(optionLines, netOptions) - takenOff(resourceLines, netResources)) : 0;
  // Rule 13: what is due on a line — its own price (stored lines expose it net of their own discount and legacy share, live lines already carry it), net of the new stay discount's share; offered = 0.
  const totalOf = (line) => (line.offered ? 0 : Math.max(0, Math.round(Number(line.totalPrice || 0) * 100)));
  const accommodationNet = Math.max(0, accommodationCents - (discount ? discount.accommodationCents + uncarried : 0));
  const lines = [
    ...(accommodation ? [{ ref: accommodation, totalCents: accommodationNet, offered: false, inComplement: 0 }] : []),
    ...[...netOptions, ...netResources].filter((line) => line.lineRef).map((line) => ({
      ref: line.lineRef, totalCents: totalOf(line), offered: Boolean(line.offered), inComplement: Number(line.inComplement || 0) === 1 ? 1 : 0, collectAt: line.collectAt || null,
    })),
  ];
  const covered = coverageForLines({ db, row, lines, onlyChosenUnfiled });
  return { ...covered, accommodation: accommodation ? covered.byRef.get(accommodation) || null : null };
}

/**
 * The same coverage on the LIVE quote of a stored stay (the fiche shows it while nothing is edited, `Prix hébergement` and every line it draws): each quote line is matched to its stored
 * `lineRef` by its key (`lineRefsByKey`: an article's first line `opt:<id>` / `res:<id>`, a later one its own ref, a custom option `custom:<label>`); a line the stay does not hold gets none.
 * Mutates `quote`: `optionLines[]` / `resourceLines[]` carry `lineRef` and `coverage`, `accommodationCoverage` and `payments` are added.
 */
function attachLiveCoverage({ db, row, quote }) {
  const refs = lineRefsByKey(db, row.id);
  // Fiche-payment-coverage rule 14 (2026-12-09) — on a composed stay one article is sold once per property: a live option line that names its property is matched
  // to the stored line of THAT property and article (in stored order when it holds several), never to the article's first line whichever property it is on.
  const propertyLines = new Map();
  const propertyScopedArticles = new Set();
  for (const stored of storedSummaryReadsModel.listReservationOptionsByReservationIdAndPropertyId(db, row.id)) {
    const key = `${Number(stored.propertyId)}|${Number(stored.optionId)}`;
    propertyScopedArticles.add(Number(stored.optionId));
    propertyLines.set(key, [...(propertyLines.get(key) || []), lineRef('reservation_options', stored.lineId)]);
  }
  const refOf = (line) => {
    if (!line.lineKey && !line.isCustom && line.optionId != null && line.propertyId != null && line.propertyId !== '') {
      const waiting = propertyLines.get(`${Number(line.propertyId)}|${Number(line.optionId)}`);
      if (waiting && waiting.length) return waiting.shift();
      // The stay holds this article per property but none is left for this property (added on the fiche, not saved yet): never borrow another property's line through `opt:<id>`.
      if (propertyScopedArticles.has(Number(line.optionId))) return null;
    }
    return refs.get(extraLineKey(line)) || null;
  };
  // The live quote does not know when a line is collected: the moment (`collectAt`) is the stored line's, by its ref.
  const collectAtByRef = new Map();
  for (const table of ['reservation_options', 'reservation_custom_options', 'reservation_resources']) {
    for (const stored of storedSummaryReadsModel.listTableByReservationId(db, table, row.id)) collectAtByRef.set(lineRef(table, stored.lineId), stored.collectAt || null);
  }
  const named = (list) => (list || []).map((line) => {
    const ref = refOf(line);
    return { ...line, lineRef: ref, collectAt: ref ? collectAtByRef.get(ref) || null : null };
  });
  const optionLines = named(quote.optionLines);
  const resourceLines = named(quote.resourceLines);
  const optionsTotal = round2(optionLines.reduce((total, line) => total + Number(line.totalPrice || 0), 0));
  const resourcesTotal = round2(resourceLines.reduce((total, line) => total + Number(line.totalPrice || 0), 0));
  // The quote's final price is net of the stay discount; the lines are as sold, and `stayCoverage` takes each family's stored share off.
  const storedDiscount = storedStayDiscount(row);
  const storedDiscountAmount = storedDiscount ? storedDiscount.amountCents / 100 : 0;
  const covered = stayCoverage({
    db, row, optionLines, resourceLines, accommodationCents: Math.round(round2(Math.max(0, Number(quote.finalPrice || 0) + storedDiscountAmount - optionsTotal - resourcesTotal)) * 100),
  });
  const withCoverage = (line) => ({ ...line, coverage: line.lineRef ? covered.byRef.get(line.lineRef) || null : null });
  quote.optionLines = optionLines.map(withCoverage);
  quote.resourceLines = resourceLines.map(withCoverage);
  quote.accommodationCoverage = covered.accommodation;
  quote.payments = covered.payments;
}

function safeAllocations(db, id) {
  try { return require('../ports/paymentLedger').create(db).allocations(id); } catch { return []; }
}

function nightsBetween(start, end) {
  if (!start || !end) return 0;
  return Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000));
}

// What the stay sold as lodging: the stored price (before the stay discount) less what its lines hold.
function accommodationOf(row, optionsTotal, resourcesTotal) {
  const discount = storedStayDiscount(row);
  return round2(Math.max(0, Number(row.finalPrice || 0) + (discount ? discount.amountCents / 100 : 0) - optionsTotal - resourcesTotal));
}

/**
 * What the fiche's coverage reads on each stored line, by `lineRef` — `Map<lineRef, settledCents>` (specs/pricing/pricing-components.md rule 37, reservations-calendar-sas-e1):
 * the money a payment in several methods or an instalment pays (filed on no line) counts like a bucket mark's, so every reader of « is this line paid? » agrees with the summary.
 */
function storedLineSettled(db, row) {
  const optionLines = storedOptionLines(db, row);
  const resourceLines = storedResourceLines(db, row);
  const total = (lines) => round2(lines.reduce((sum, l) => sum + l.totalPrice, 0));
  const covered = stayCoverage({
    db, row, optionLines, resourceLines, accommodationCents: Math.round(accommodationOf(row, total(optionLines), total(resourceLines)) * 100), onlyChosenUnfiled: true,
  });
  return new Map([...covered.byRef].map(([ref, coverage]) => [ref, Number(coverage.settledCents) || 0]));
}

/**
 * @param {object} p
 * @param {object} p.row         the stored reservation row
 * @param {object} p.db
 * @param {{rate: number}} p.vatRegime   the VAT regime in force for the stay (`vatRegimeModel.forRow`)
 * @param {object} p.headline    `storedHeadlineOf(row)`
 * @param {number} p.refundsTotal   book refunds of the stay
 * @param {number} p.midStayRemaining  what the mid-stay notes still ask at check-out
 */
// `touristTaxFigureOf` is handed in by the caller: reading the engine here would close an import cycle through the stay repository.
function buildStoredSummary({ row, db, vatRegime, headline, refundsTotal = 0, midStayRemaining = 0, touristTaxFigureOf = () => null }) {
  const channel = saleChannel(row.platform);
  const isPlatform = channel.namedChannel;
  const acompteCommission = isPlatform ? round2(row.acompteCommissionAmount) : 0;
  const soldeCommission = isPlatform ? round2(row.platformCommissionAmount) : 0;
  const totalCommission = platformTotalCommission(acompteCommission, soldeCommission);
  // With an installment plan the pre-arrival money is the plan's, not the (zeroed) acompte and solde.
  const preArrival = round2(Number(row.depositAmount || 0) + Number(row.balanceAmount || 0)
    + Number(row.installmentsPaidAmount || 0) + Number(row.installmentsUnpaidAmount || 0));
  const tax = round2(row.touristTaxTotal);

  const optionLines = storedOptionLines(db, row);
  const resourceLines = storedResourceLines(db, row);
  const optionsTotal = round2(optionLines.reduce((total, l) => total + l.totalPrice, 0));
  const resourcesTotal = round2(resourceLines.reduce((total, l) => total + l.totalPrice, 0));
  // Rule 11 of the stay discount: the rows read as sold, before the discount, and the stored line follows them — what the row stored, never today's engine.
  const discount = storedStayDiscount(row);
  const discountAmount = discount ? discount.amountCents / 100 : 0;
  const accommodation = accommodationOf(row, optionsTotal, resourcesTotal);
  const vatRate = vatRegime.rate;
  const vatOf = (ttc) => splitTtc(ttc, vatRate).vat;
  const totalVatAmount = round2(vatOf(Math.max(0, accommodation - (discount ? discount.accommodationCents / 100 : 0)))
    + vatOf(Math.max(0, optionsTotal - (discount ? discount.optionsCents / 100 : 0))) + vatOf(Math.max(0, resourcesTotal - (discount ? discount.resourcesCents / 100 : 0))));

  // Who collects the tourist tax — the platform's own settings, the same three cases as the engine.
  const platformKey = String(row.platform || 'direct').trim().toLowerCase();
  const collects = isPlatformCollectingTouristTax(db, row.propertyId, platformKey, row.touristTaxModeSnapshot);
  const remittedByOwner = isTouristTaxRemittedByOwner(db, row.propertyId, platformKey, row.touristTaxModeSnapshot);
  const withheld = storedWithheldTax(row);
  // A tax the operator stated as withheld by the platform, on a row that keeps no tax of its own, is the platform's: the card prints it struck with its « Plateforme » tag and the cascade deducts it, so the
  // lines add up to the same « Total du séjour » as the sticky bar.
  const touristTaxOfferedByPlatform = (collects && !remittedByOwner) || withheld != null;
  // The report's reading (`platformRemittedRows`): the party the row keeps, else the report's reading: the engine's sold party, else its original tax less the guests added since.
  const platformPartEstimate = (() => {
    if (!touristTaxOfferedByPlatform) return null;
    let sold = null;
    try { sold = typeof row.touristTaxSoldParty === 'string' ? JSON.parse(row.touristTaxSoldParty) : row.touristTaxSoldParty; } catch { sold = null; }
    if (sold && sold.total != null && Number.isFinite(Number(sold.total))) return round2(Number(sold.total));
    const figure = touristTaxFigureOf(db, row) || {};
    return figure.touristTaxSoldPartyTotal != null
      ? round2(figure.touristTaxSoldPartyTotal)
      : Math.max(0, round2(Number(figure.touristTaxOriginalTotal || 0) - round2(row.touristTaxAddedGuestsAmount)));
  })();

  // A deferred complement is filed at the end of stay while due, once settled together with it, or when the end of stay is
  // 0 € (complement-buckets-by-moment rule 4, revision 2026-11-08; defer rules 22 and 24). Otherwise it was collected at check-in.
  const deferred = isComplementDeferred(row);
  const endOfStay = round2(row.endOfStayComplementAmount);
  const complement = round2(row.complementAmount);
  const complementSplit = {
    arrival: deferred ? 0 : complement,
    duringStay: 0,
    endOfStay: round2(endOfStay + (deferred ? complement : 0)),
  };

  const covered = stayCoverage({
    db, row, optionLines, resourceLines, accommodationCents: Math.round(accommodation * 100),
  });
  const withCoverage = (line) => ({ ...line, coverage: line.lineRef ? covered.byRef.get(line.lineRef) || null : null });
  const nightlyBreakdown = storedNightlyBreakdown(db, row, row.totalPrice == null ? accommodation : round2(row.totalPrice));
  const persons = (Number(row.adults || 1) || 1) + (Number(row.children || 0) || 0) + (Number(row.teens || 0) || 0);
  const summary = {
    nights: nightsBetween(row.startDate, row.endDate),
    nightlyBreakdown,
    accommodationDetail: accommodationDetailOf({
      nights: nightlyBreakdown, shown: accommodation, extraGuest: extraGuestFactsOf({ tariff: parseTariff(row.tariffSnapshot), persons }),
    }),
    optionLines: optionLines.map(withCoverage),
    resourceLines: resourceLines.map(withCoverage),
    accommodation,
    accommodationCoverage: covered.accommodation,
    payments: covered.payments,
    accommodationBase: row.totalPrice == null ? null : round2(row.totalPrice),
    optionsTotal,
    resourcesTotal,
    discountAmount: 0,
    ...(discount ? { stayDiscount: storedStayDiscountLine(row, discountAmount) } : {}),
    vatRate,
    vatRegime,
    vatPercentageAccommodation: vatRate,
    totalVatAmount,
    totalNetPrice: round2(Number(row.finalPrice || 0) - totalVatAmount),
    vatByRate: vatByRateOfSingleRate({
      regime: vatRegime, rate: vatRate, net: round2(Number(row.finalPrice || 0) - totalVatAmount), vat: totalVatAmount,
    }),
    depositDueDate: row.depositDueDate || null,
    balanceDueDate: row.balanceDueDate || null,
    finalPrice: round2(row.finalPrice),
    touristTaxTotal: tax,
    touristTaxOriginalTotal: tax,
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 18 — the fiche prints its own line, as on the live quote.
    touristTaxAddedGuestsAmount: round2(row.touristTaxAddedGuestsAmount),
    touristTaxInComplement: flag(row.touristTaxInComplement),
    touristTaxOfferedByPlatform,
    touristTaxCollectedOnArrival: !collects && isPlatform && tax > 0,
    touristTaxReversedByPlatform: !touristTaxOfferedByPlatform && collects && remittedByOwner && tax > 0,
    platformTouristTaxWithheld: withheld,
    // The platform's part: what it withheld when stated, else the party it sold (the row keeps it) — as the report's platform row and the live quote read it.
    touristTaxPlatformAmount: touristTaxOfferedByPlatform ? (withheld ?? platformPartEstimate) : null,
    touristTaxPlatformEstimate: touristTaxOfferedByPlatform ? platformPartEstimate : null,
    platformSale: channel.platformSale,
    depositAmount: round2(row.depositAmount),
    balanceAmount: round2(row.balanceAmount),
    complementAmount: complement,
    endOfStayComplementTotal: endOfStay,
    midStaySettledTotal: 0,
    midStayRemainingTotal: round2(midStayRemaining),
    complementSplit,
    refundsTotal: round2(refundsTotal),
    preArrivalAmount: preArrival,
    totalStayPrice: round2(Number(row.finalPrice || 0) + tax),
    sejourNetTotal: headline ? (headline.label === 'Vous percevez' ? headline.amount : (headline.secondary ? headline.secondary.amount : headline.amount)) : null,
    acompteCommissionAmount: acompteCommission,
    platformCommissionAmount: soldeCommission,
    totalPlatformCommission: totalCommission,
    platformNetReceivedAmount: totalCommission > 0 ? round2(preArrival - totalCommission) : null,
    headline,
  };
  summary.summaryCascade = summaryCascade(summary);
  return summary;
}

module.exports = { buildStoredSummary, attachLiveCoverage, storedLineSettled };
