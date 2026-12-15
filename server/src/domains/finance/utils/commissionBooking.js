/**
 * How a platform's commission is booked, in one sentence the « Paiement plateforme » block prints
 * (specs/platforms/platform-host-statement-and-commission-vat.md rule 10):
 *   « 78,00 € TTC = 65,00 € HT + 13,00 € de TVA déductible · compte 62260500 »            (France)
 *   « 124,78 € · UE, TVA autoliquidée 24,96 € · compte 62260300 »                         (UE)
 *   « 61,00 € · sans TVA · compte 62260600 »                                              (sans TVA)
 * The regime and the account are the platform row's (read at the period in force when the commission was paid, rule 30); the VAT rate and the default account are the accounting export's settings — the sentence
 * exists only while that plugin is live (without it nothing is booked), and is `null` without a commission.
 * It tells what the journal books (`resolveCommissionConfig`): under a « Sans TVA » sales regime the commission is a plain cost whatever the
 * platform row says, and with the plugin's « lignes d'autoliquidation » switched off an EU commission carries no self-assessed amount.
 */
const financeReadsModel = require('../models/financeReadsModel');
const { roundMoneyStrict: round2 } = require('../../../shared/money');
const { commissionRegimeOf, periodAt } = require('./commissionRegime');
const { netFirst, ttcFromNet } = require('../../pricing/utils/pricing/vat');
const { formatEuros } = require('../../reservations/utils/reservationLedger');

const PLUGIN_ID = 'accounting-export';

function settingsOf(db) {
  const stored = new Map();
  try {
    financeReadsModel.pluginSettingRows(db, PLUGIN_ID).forEach((r) => stored.set(r.key, r.value));
  } catch (_) { /* no store: the defaults */ }
  const rate = Number(String(stored.get('vatRateCommission') ?? '20').replace(',', '.'));
  let periods = { platforms: {}, defaults: [] };
  try {
    const parsed = JSON.parse(stored.get('commissionPeriods'));
    periods = { platforms: (parsed && parsed.platforms) || {}, defaults: (parsed && Array.isArray(parsed.defaults)) ? parsed.defaults : [] };
  } catch (_) { /* never changed: the live values are the only period */ }
  return {
    rate: Number.isFinite(rate) ? rate : 20,
    defaultAccount: String(stored.get('defaultCommissionAccountNumber') || '622600'),
    periods,
    reverseChargeLines: String(stored.get('reverseChargeLines') ?? '1') !== '0',
  };
}

// The stay's own sales regime, as the journal reads it; without the stay (or the VAT periods) the commission is deductible as before.
function salesRegimeOf(db, stay) {
  if (!stay) return null;
  try {
    return require('../models/vatRegimeModel').forRow(db, stay).regime;
  } catch (_) {
    return null;
  }
}

function commissionBookingSentence({ db, platformRow, commission, live = null, stay = null }) {
  const total = round2(Number(commission) || 0);
  if (!(total > 0) || !platformRow) return null;
  const isLive = live == null ? require('../../settings/ports/pluginHost').registry.isLive(PLUGIN_ID) : live;
  if (!isLive) return null;
  const settings = settingsOf(db);
  const { reverseChargeLines } = settings;
  // Rule 30 — the period in force at the commission's payment date (the journal's own month), not the live settings.
  const date = stay ? (stay.balancePaidDate || stay.depositPaidDate || null) : null;
  const platformPeriod = periodAt(settings.periods.platforms[platformRow.id], date);
  const ratePeriod = periodAt(settings.periods.defaults, date);
  const rate = ratePeriod ? Number(ratePeriod.vatRateCommission) : settings.rate;
  const defaultAccount = ratePeriod ? ratePeriod.defaultAccount : settings.defaultAccount;
  const row = platformPeriod
    ? { ...platformRow, commissionVatRegime: platformPeriod.regime, hasVatOnCommission: platformPeriod.regime === 'fr_vat' ? 1 : 0, commissionAccountNumber: platformPeriod.account }
    : platformRow;
  const account = row.commissionAccountNumber || defaultAccount;
  const regime = salesRegimeOf(db, stay) === 'not_subject' ? 'no_vat' : commissionRegimeOf(row);
  if (regime === 'fr_vat') {
    const ht = round2(netFirst(total, rate).net);
    return `${formatEuros(total)} TTC = ${formatEuros(ht)} HT + ${formatEuros(round2(total - ht))} de TVA déductible · compte ${account}`;
  }
  if (regime === 'eu_reverse_charge' && !reverseChargeLines) return `${formatEuros(total)} · UE, sans TVA autoliquidée · compte ${account}`;
  if (regime === 'eu_reverse_charge') {
    return `${formatEuros(total)} · UE, TVA autoliquidée ${formatEuros(round2(ttcFromNet(total, rate) - total))} · compte ${account}`;
  }
  return `${formatEuros(total)} · sans TVA · compte ${account}`;
}

module.exports = { commissionBookingSentence };
