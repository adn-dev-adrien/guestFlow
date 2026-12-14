/**
 * VAT — the one place a rate is resolved and a VAT is cut out of a TTC amount (specs/pricing/pricing-components.md §3 rules 51, 61, 62).
 *
 * Contract:
 * - `resolveRate(vatClass, customerContext, { regime, settings })` → the rate in percent. A franchise regime
 *   (`regime.regime === 'not_subject'`) and the class `outOfScope` give 0; otherwise the setting
 *   `vat.rate.<vatClass>.<customerContext>` when it is set, else (PR A) the regime's rate for `hosted`. An `external`
 *   rate nobody set throws `VAT_RATE_UNKNOWN`.
 * - `vatOf(taggedAmounts, { regime, settings })` → `{ amounts, groups, byRate, totals }` from
 *   `[{ amountCents (TTC), vatClass, customerContext, source, docKey }]`. The VAT is rounded ONCE per (vatClass, rate,
 *   customerContext) group on the group's TTC total, then shared over the group's amounts by largest remainder
 *   (`money.allocateCents`) for per-line display: `amounts[i] = { ...tagged, rate, vatCents, netCents }`.
 * - Named rounding strategies, each the arithmetic of a reader that existed before this unit and moved here unchanged:
 *   `splitTtc` (engine, accounting buckets: VAT first, net by difference), `netFirst` (hourly bookings: net first, VAT by
 *   difference; `netFirstCents` / `ttcFromNetCents` its twin on the cents of a Qonto invoice line), `htOfPortion` (finance pages: the HT share of a TTC portion), and the Qonto basket's integer-cent helpers
 *   `rateToBasis`, `lineTotalCents`, `htFromTtc`.
 *
 * Pure: no DB, no clock. The caller hands the regime (`vatRegimeModel.forRow`) and, optionally, the settings.
 */
const {
  roundMoney, toCents, fromCents, allocateCents,
} = require('../../../../../shared/money');
const {
  rateKey, settingsSchema, VAT_CLASSES, ARTICLE_VAT_CLASSES,
} = require('./settingsSchema');

function readSetting(settings, key) {
  if (!settings) return undefined;
  const value = typeof settings.get === 'function' ? settings.get(key) : settings[key];
  return value === undefined || value === null || value === '' ? undefined : Number(value);
}

function resolveRate(vatClass, customerContext, { regime = null, settings = null } = {}) {
  if (regime && regime.regime === 'not_subject') return 0;
  if (vatClass === 'outOfScope') return 0;
  const configured = readSetting(settings, rateKey(vatClass, customerContext));
  if (Number.isFinite(configured)) return configured;
  if (customerContext === 'hosted' && regime) return Number(regime.rate || 0);
  const error = new Error(`VAT_RATE_UNKNOWN: ${rateKey(vatClass, customerContext)}`);
  error.code = 'VAT_RATE_UNKNOWN';
  throw error;
}

// Strategy « VAT first »: the VAT is the rounded share of the TTC, the net is what is left.
function splitTtc(ttc, rate) {
  const vat = roundMoney(ttc * (rate / (100 + rate)));
  const net = roundMoney(ttc - vat);
  return { vat, net };
}

// Strategy « net first »: the net is the rounded TTC without VAT, the VAT is what is left.
function netFirst(total, rate) {
  const net = roundMoney(total / (1 + rate / 100));
  return { amount: roundMoney(total - net), net };
}

// Strategy « TTC from net »: the gross of a net amount at a rate (a frozen HT base read back as the TTC nightly price).
function ttcFromNet(net, rate) {
  return roundMoney(net * (1 + rate / 100));
}

// Strategy « HT share »: the HT of a TTC portion of a stay is the portion times the HT fraction of the stay's whole TTC
// (the VAT-able price over the VAT-able price plus the tourist tax, the tax bearing no VAT).
function htOfPortion({
  portion: ttcPortion, finalPrice: finalPriceInput, touristTaxTotal, vatRate,
}) {
  const portion = Number(ttcPortion || 0);
  if (portion <= 0) return 0;
  const finalPrice = Math.max(0, Number(finalPriceInput || 0));
  const tax = Math.max(0, Number(touristTaxTotal || 0));
  const fullTtc = finalPrice + tax;
  if (fullTtc <= 0) return 0;
  const ratio = (finalPrice / (1 + vatRate / 100)) / fullTtc;
  return roundMoney(portion * ratio);
}

// Strategy « HT share of the lines »: the HT of a TTC portion of a stay is the portion times the share of the stay's sale lines
// that is revenue net of VAT, each line cut by `vatOf` (rule 61): Σ net of the revenue lines over Σ the TTC of every line, the
// tourist tax (`kind: 'touristTax'`) weighing in the TTC and bringing no revenue. `lines` = `[{ kind, totalCents, vat: { vatCents } }]`.
function htOfLines({ portion: ttcPortion, lines }) {
  const portion = Number(ttcPortion || 0);
  if (portion <= 0) return 0;
  // The stay discount's entry (negative) lowers both the TTC and the net it weighs in; every other line counts for what it is, never below 0.
  const signed = (line) => line.kind === 'stayDiscount';
  const ttcOf = (line) => (signed(line) ? Number(line.totalCents || 0) : Math.max(0, Number(line.totalCents || 0)));
  const vatOfLine = (line) => (signed(line) ? Number((line.vat && line.vat.vatCents) || 0) : Math.max(0, Number((line.vat && line.vat.vatCents) || 0)));
  const ttcCents = (lines || []).reduce((sum, line) => sum + ttcOf(line), 0);
  if (ttcCents <= 0) return 0;
  const netCents = (lines || []).filter((line) => line.kind !== 'touristTax')
    .reduce((sum, line) => sum + ttcOf(line) - vatOfLine(line), 0);
  return roundMoney(portion * (netCents / ttcCents));
}

// Strategy « net first, in cents » (the Qonto invoice lines): the HT of a TTC amount in cents, and back. Qonto numbers each line itself,
// so the invoice issuer starts from the HT a line would have and nudges it by a cent or two until Qonto's own totals add up. Both
// are the float arithmetic the issuer always used, moved here unchanged (rule 64, Q-C8: no issued document moves); `lineTotalCents`
// below is the integer-exact twin, which agrees on 10 % and 20 % and may differ by one cent on a half-cent tie at other rates.
const netFirstCents = (ttcCents, rate) => Math.round(ttcCents / (1 + Number(rate || 0) / 100));
const ttcFromNetCents = (htCents, rate) => Math.round(htCents * (1 + Number(rate || 0) / 100));

// Rate as integer hundredths-of-a-percent so 10 % → 1000, 8.5 % → 850, 20 % → 2000. Keeps everything
// in integers: a line total = htCents × (10000 + R) / 10000.
function rateToBasis(vatRatePercent) {
  return Math.round(Number(vatRatePercent || 0) * 100);
}

// Qonto's per-line total (cents) for an HT amount at rate R (basis). Half-up, integer-exact.
function lineTotalCents(htCents, R) {
  if (R <= 0) return htCents;
  return Math.floor((htCents * (10000 + R) + 5000) / 10000);
}

// HT (cents) whose Qonto line total is ≤ the TTC target (floor → non-negative residual).
function htFromTtc(ttcCents, R) {
  if (R <= 0) return ttcCents;
  return Math.floor((ttcCents * 10000) / (10000 + R));
}

function vatOf(taggedAmounts, { regime = null, settings = null } = {}) {
  const list = (taggedAmounts || []).map((tagged) => ({
    ...tagged,
    customerContext: tagged.customerContext || 'hosted',
    rate: resolveRate(tagged.vatClass, tagged.customerContext || 'hosted', { regime, settings }),
  }));
  const byKey = new Map();
  list.forEach((amount, index) => {
    const key = `${amount.vatClass}|${amount.rate}|${amount.customerContext}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        vatClass: amount.vatClass, rate: amount.rate, customerContext: amount.customerContext, indexes: [],
      });
    }
    byKey.get(key).indexes.push(index);
  });

  const groups = [...byKey.values()].map((group) => {
    const ttcCents = group.indexes.reduce((sum, index) => sum + Math.round(Number(list[index].amountCents || 0)), 0);
    const { vat } = splitTtc(fromCents(ttcCents), group.rate);
    const vatCents = toCents(vat);
    const shares = allocateCents(vatCents, group.indexes.map((index) => Math.round(Number(list[index].amountCents || 0))));
    group.indexes.forEach((index, position) => {
      list[index].vatCents = shares[position];
      list[index].netCents = Math.round(Number(list[index].amountCents || 0)) - shares[position];
    });
    return {
      vatClass: group.vatClass,
      rate: group.rate,
      customerContext: group.customerContext,
      count: group.indexes.length,
      ttcCents,
      vatCents,
      netCents: ttcCents - vatCents,
    };
  });

  const byRateMap = new Map();
  for (const group of groups) {
    const row = byRateMap.get(group.rate) || {
      rate: group.rate, ttcCents: 0, vatCents: 0, netCents: 0,
    };
    row.ttcCents += group.ttcCents;
    row.vatCents += group.vatCents;
    row.netCents += group.netCents;
    byRateMap.set(group.rate, row);
  }
  const totals = groups.reduce((sum, group) => ({
    ttcCents: sum.ttcCents + group.ttcCents,
    vatCents: sum.vatCents + group.vatCents,
    netCents: sum.netCents + group.netCents,
  }), { ttcCents: 0, vatCents: 0, netCents: 0 });

  return {
    amounts: list, groups, byRate: [...byRateMap.values()], totals,
  };
}

// Rule 62 (loop t4 B4-4) — the VAT of one (class, rate) group of a document, cut ONCE on the group's TTC: what the journal books for a sale document and
// what its Qonto invoice must state for the items of that group (`invoiceIssuer` per-group targets). 0 on a group with no money.
function groupVatCents(ttcCents, rate) {
  return ttcCents > 0
    ? vatOf([{ amountCents: ttcCents, vatClass: 'external', customerContext: 'external' }], { regime: null, settings: { get: () => rate } }).totals.vatCents
    : 0;
}

module.exports = {
  groupVatCents,
  settingsSchema,
  VAT_CLASSES,
  ARTICLE_VAT_CLASSES,
  vatOf,
  resolveRate,
  splitTtc,
  netFirst,
  netFirstCents,
  ttcFromNetCents,
  ttcFromNet,
  htOfPortion,
  htOfLines,
  rateToBasis,
  lineTotalCents,
  htFromTtc,
};
