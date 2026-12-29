/**
 * Accounting constants — the bridge between GuestFlow's revenue buckets and the accountant's chart of
 * accounts. Single source of truth for account numbers, bucket → account mapping, and the auxiliary
 * client-account format. See specs/accounting/accountant-accounting-export.md §3.4.
 *
 * Turnover basis (decided 2026-05-29): the accounting lines (70xxx + TVA) sit on the **net** (the
 * `finalPrice` the owner receives). For platform-sourced bookings, the gross (what the guest paid the
 * platform) and the commission appear only in the trailing info columns of the CSV. To switch to a
 * gross-as-turnover model, change `RECOGNISE_REVENUE_ON` and the bucket-amount source in
 * `accountingExport.js` — the rest stays.
 */

const REVENUE_ACCOUNTS = {
  ACCOMMODATION: '70600000', // LOCATION GITE
  COMPLEMENTARY: '70600010', // PRESTATIONS COMPLÉMENTAIRES GITE (options + custom options)
  ACTIVITIES:    '70601000', // ACTIVITÉS DIVERSES (resources)
  // specs/plugins/meetch-cancellation-insurance.md rule 39 — what the insurer pays the domain for a policy sold: exempt of VAT (art. 261 C 2° CGI).
  INSURANCE_COMMISSION: '70820000',
};

const VAT_ACCOUNTS = {
  STANDARD_20: '44571200', // TVA 20%
  REDUCED_10:  '44571100', // TVA 10%
};

// Pass-through accounts — money on the customer's debit that isn't owner revenue. The
// `TOURIST_TAX` (46710000) mirrors the standard export format: the tax is part of the
// encaissement TTC (so the customer's debit covers it), but credited to a "compte d'attente"
// because the owner owes it to the commune rather than recognising it as turnover.
const PASS_THROUGH_ACCOUNTS = {
  TOURIST_TAX: '46710000',
  // specs/payments/cancellation-insurance.md rule 36 — the premium of a cancellation insurance resold at cost is collected for the insurer: a
  // third-party account, never revenue. A default the accountant changes in the Plan comptable (role `insurancePremiumAccount`).
  INSURANCE_PREMIUM: '46720000',
};

// accounting-platform-commission-and-no-deposit.md §3.1.
// Fallback compte commission when a platform row doesn't have its own number set on
// `/comptabilite/plateformes` AND the global default in app_settings is somehow NULL
// (defensive — the schema default is also '622600').
const DEFAULT_COMMISSION_ACCOUNT = '622600';
// Compte de TVA déductible sur les commissions plateforme. Une seule ligne unique au tier;
// le taux (default 20 %) est configuré globalement dans Settings (vatRateCommission).
const VAT_DEDUCTIBLE_COMMISSION_ACCOUNT = '44566000';

// specs/payments/cancellation-compensation.md §3.3 rule 16. Compte crédité quand une plateforme verse une
// indemnité pour un séjour annulé : un produit divers de gestion courante, PAS du chiffre d'affaires
// hébergement (aucune nuitée n'a été vendue). Fallback quand le réglage global est vide; le taux de
// TVA associé (0 % par défaut = hors champ) vit dans app_settings.vatRateCancellationCompensation.
const DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT = '75880000';

// specs/sas/arrival-payment-detail-and-adjustment.md §3.4 rule 24. Compte PCG des « rabais, remises et
// ristournes accordés par l'entreprise » : une réduction consentie au client à la porte est une
// DIMINUTION du produit, pas un produit plus petit. L'hébergement reste crédité au brut et la remise
// porte sa propre ligne — c'est ce que l'opérateur doit pouvoir relire dans le journal.
const DISCOUNT_ACCOUNT = '70900000';

// Rule 25 — un pourboire n'est pas la contrepartie d'une prestation : produit divers de gestion
// courante, hors TVA. Même compte que l'indemnité d'annulation, pour la même raison.
const TIP_ACCOUNT = DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT;

// specs/accounting/reconciliation-assisted-matching.md rule 28 — what a platform keeps on a payout besides its
// commission and the tourist tax (host cancellation fee, relocation costs…): autres charges de gestion
// courante. A PLACEHOLDER until the accountant gives the number: editable in the Plan comptable.
const PLATFORM_PENALTY_ACCOUNT = '658000';

// Well-known commission accounts the accountant uses. Adrien's accountant gave these by
// email 2026-06-04; new platforms get a generic `622600` fallback until the operator
// configures the right number on `/comptabilite/plateformes`. Since 2026-11-26 (specs/platforms/platform-host-statement-and-commission-vat.md
// rule 18) the labels are the cabinet's: the account follows the VAT regime of the platform's commission, not the platform's name.
const COMMISSION_ACCOUNT_LABELS = {
  '622600':   'Frais commission générique',
  '62260300': 'Commissions plateformes UE',
  '62260400': 'Frais Abritel',
  '62260500': 'Commissions plateformes France',
  '62260600': 'Commissions et frais sans TVA',
};

// specs/platforms/platform-host-statement-and-commission-vat.md rules 13-15 — the VAT regime of a platform's commission: `fr_vat` (a French platform,
// 20 % VAT deductible: HT + `44566000`), `eu_reverse_charge` (an EU platform: the full amount, VAT self-assessed in the export) and `no_vat`
// (the full amount). Each regime names the plan role of the account it proposes.
const COMMISSION_REGIMES = Object.freeze(['fr_vat', 'eu_reverse_charge', 'no_vat']);
const DEFAULT_COMMISSION_REGIME = 'no_vat';
const REGIME_ACCOUNT_ROLES = Object.freeze({
  fr_vat: 'commissionFrAccount',
  eu_reverse_charge: 'commissionEuAccount',
  no_vat: 'commissionNoVatAccount',
});
const REGIME_LABELS = Object.freeze({
  fr_vat: 'France — TVA 20 % déductible',
  eu_reverse_charge: 'UE — autoliquidation',
  no_vat: 'Sans TVA',
});

// Rule 15 — the VAT a commission of an EU platform is assessed on by us: deducted and due for the same amount, so the entry stays balanced.
const REVERSE_CHARGE_ACCOUNTS = Object.freeze({ DEDUCTIBLE: '44566200', DUE: '44520000' });

function commissionAccountLabel(account) {
  const key = String(account || '').trim();
  if (COMMISSION_ACCOUNT_LABELS[key]) return COMMISSION_ACCOUNT_LABELS[key];
  if (key) return `Frais commission (${key})`;
  return '';
}

// Human label per account number — drives the "intitulé" column in the visual journal preview on the
// Comptabilité page (not in the CSV itself, which keeps to the accountant's column list).
const ACCOUNT_LABELS = {
  [REVENUE_ACCOUNTS.ACCOMMODATION]: 'Location gîte',
  [REVENUE_ACCOUNTS.COMPLEMENTARY]: 'Prestation complémentaire',
  [REVENUE_ACCOUNTS.ACTIVITIES]:    'Activité diverse',
  [REVENUE_ACCOUNTS.INSURANCE_COMMISSION]: 'Commission d’assurance',
  [VAT_ACCOUNTS.REDUCED_10]:  'TVA 10 %',
  [VAT_ACCOUNTS.STANDARD_20]: 'TVA 20 %',
  [PASS_THROUGH_ACCOUNTS.TOURIST_TAX]: 'Taxe de séjour',
  [PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM]: 'Prime d’assurance annulation',
  [DISCOUNT_ACCOUNT]: 'Rabais accordé',
  [VAT_DEDUCTIBLE_COMMISSION_ACCOUNT]: 'TVA déductible commission',
  [REVERSE_CHARGE_ACCOUNTS.DEDUCTIBLE]: 'TVA déductible autoliquidée',
  [REVERSE_CHARGE_ACCOUNTS.DUE]: 'TVA due intracommunautaire',
  [DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT]: "Indemnité d'annulation",
  [PLATFORM_PENALTY_ACCOUNT]: 'Pénalité plateforme',
};

function accountLabel(account) {
  if (ACCOUNT_LABELS[account]) return ACCOUNT_LABELS[account];
  if (String(account || '').startsWith('C')) return 'Compte client';
  // Dynamic commission accounts (any 6226xx beyond the well-known map).
  if (String(account || '').startsWith('6226')) return commissionAccountLabel(account);
  // Any 75xxxx the operator configures for cancellation compensations (75880000 is only the default).
  if (String(account || '').startsWith('75')) return "Indemnité d'annulation";
  return '';
}

// Journal de ventes — fixed in the column layout decided 2026-06-01 from Adrien's accountant
// example. Constant lives here so the column-set lives next to the other accounting bridges.
const SALES_JOURNAL_CODE = 'VT';

// Which revenue account each GuestFlow bucket lands in. See spec §3.4 rule 12.
const BUCKET_TO_ACCOUNT = {
  accommodation: REVENUE_ACCOUNTS.ACCOMMODATION,
  options:       REVENUE_ACCOUNTS.COMPLEMENTARY,
  customOptions: REVENUE_ACCOUNTS.COMPLEMENTARY, // custom options ride with options
  resources:     REVENUE_ACCOUNTS.ACTIVITIES,
  // Rule 36 of specs/payments/cancellation-insurance.md — the premium of a processor-priced insurance line, exempt, booked for the insurer.
  insurancePremium: PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM,
};

// Refund (« avoir ») buckets → account. Same three revenue accounts as a sale, plus the tourist-tax
// pass-through: giving back a tax the guest paid us reverses the 46710000 line, never a 70xxx one
// (specs/payments/reservation-refunds.md §3.4 rule 22).
const REFUND_BUCKET_TO_ACCOUNT = {
  ...BUCKET_TO_ACCOUNT,
  touristTax: PASS_THROUGH_ACCOUNTS.TOURIST_TAX,
};

// Resolve the VAT account from a rate (10 % → reduced ; everything else → standard).
function vatAccountForRate(ratePercent) {
  return Number(ratePercent) === 10 ? VAT_ACCOUNTS.REDUCED_10 : VAT_ACCOUNTS.STANDARD_20;
}

// Auxiliary client-account format: `C` + first N chars of the last name, uppercased, accent-stripped,
// non-alphanumerics removed. N = 6 (matches the accountant's example: `CMOREL`, `CCARREL`).
// No X-padding — the accountant's example uses variable-width codes (`CMOREL` = 6 chars,
// `CCARREL` = 7 chars). Empty / unknown names fall back to `CXXXXX` so the column is never
// blank (the accountant's import requires a non-empty customer code).
const CLIENT_ACCOUNT_NAME_CHARS = 6;
const CLIENT_ACCOUNT_FALLBACK = 'CXXXXX';

function buildClientAccount(lastName, { chars = CLIENT_ACCOUNT_NAME_CHARS } = {}) {
  const raw = String(lastName || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return CLIENT_ACCOUNT_FALLBACK;
  return `C${cleaned.slice(0, chars)}`;
}

// specs/plugins/plugins-phase-p-productisation.md rules 27–29 — the numbers an accountant may change, as
// settings of this plugin, with today's constants as defaults. The engine below keeps writing the
// default numbers; `planMapper` turns them into the plan's when the rows are produced, so the CSV is
// byte-identical while the plan is untouched. Tips are not mapped: their default is the compensation
// account's, so the model names the tip account on the entry itself.
const PLAN_DEFAULTS = Object.freeze({
  accommodationAccount: REVENUE_ACCOUNTS.ACCOMMODATION,
  complementaryAccount: REVENUE_ACCOUNTS.COMPLEMENTARY,
  activitiesAccount: REVENUE_ACCOUNTS.ACTIVITIES,
  vat20Account: VAT_ACCOUNTS.STANDARD_20,
  vat10Account: VAT_ACCOUNTS.REDUCED_10,
  touristTaxAccount: PASS_THROUGH_ACCOUNTS.TOURIST_TAX,
  insurancePremiumAccount: PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM,
  insuranceCommissionAccount: REVENUE_ACCOUNTS.INSURANCE_COMMISSION,
  commissionVatAccount: VAT_DEDUCTIBLE_COMMISSION_ACCOUNT,
  discountAccount: DISCOUNT_ACCOUNT,
  tipAccount: TIP_ACCOUNT,
  platformPenaltyAccount: PLATFORM_PENALTY_ACCOUNT,
  // Rule 14 — the account each VAT regime of a commission proposes, and rule 15 — the two accounts of the self-assessment of an EU commission,
  // with the switch that leaves its two lines out of the export (the cabinet's `INTRACOM` code may already generate them).
  commissionFrAccount: '62260500',
  commissionEuAccount: '62260300',
  commissionNoVatAccount: '62260600',
  reverseChargeDeductibleAccount: REVERSE_CHARGE_ACCOUNTS.DEDUCTIBLE,
  reverseChargeDueAccount: REVERSE_CHARGE_ACCOUNTS.DUE,
  reverseChargeLines: '1',
  // Rule 16 — the VAT code of each line, the last column of the CSV: a sale by the rate of its line, an EU commission, a French deductible one.
  vatCodeRate10: 'TI',
  vatCodeRate20: 'TN',
  vatCodeRate55: 'TR',
  vatCodeReverseCharge: 'INTRACOM',
  vatCodeDeductible20: '',
  // The account of the drinks sold outside a stay: empty until the accountant sets it, an export holding a drink is refused meanwhile (outside-visit spec rule 43).
  drinksRevenueAccount: '',
  journalCode: SALES_JOURNAL_CODE,
});
const MAPPED_ROLES = Object.freeze([
  'accommodationAccount', 'complementaryAccount', 'activitiesAccount', 'vat20Account', 'vat10Account',
  'touristTaxAccount', 'insurancePremiumAccount', 'insuranceCommissionAccount', 'commissionVatAccount', 'discountAccount', 'reverseChargeDeductibleAccount', 'reverseChargeDueAccount',
]);

function planMapper(plan = {}) {
  const toPlan = new Map();
  const toDefault = new Map();
  for (const role of MAPPED_ROLES) {
    const fallback = PLAN_DEFAULTS[role];
    const own = String((plan && plan[role]) || fallback).trim();
    toPlan.set(fallback, own);
    if (!toDefault.has(own)) toDefault.set(own, fallback);
  }
  return {
    account: (account) => (toPlan.has(String(account)) ? toPlan.get(String(account)) : account),
    defaultOf: (account) => (toDefault.has(String(account)) ? toDefault.get(String(account)) : String(account)),
    journal: String((plan && plan.journalCode) || SALES_JOURNAL_CODE).trim(),
  };
}

// How a sale's amounts are sourced. 'gross' = guest-paid (`clientGrossAmount`); 'net' = owner-
// received (`finalPrice`). Switched to 'gross' on 2026-06-04 per the accountant's email + the
// commission-as-journal-line rework (spec accounting-platform-commission-and-no-deposit.md §3.5
// rule 12). For directs gross === finalPrice (populated by the reservations model + boot
// backfill), so the entry shape collapses to the legacy direct one (no commission lines).
const RECOGNISE_REVENUE_ON = 'gross';

module.exports = {
  REVENUE_ACCOUNTS,
  VAT_ACCOUNTS,
  PASS_THROUGH_ACCOUNTS,
  ACCOUNT_LABELS,
  COMMISSION_ACCOUNT_LABELS,
  DEFAULT_COMMISSION_ACCOUNT,
  VAT_DEDUCTIBLE_COMMISSION_ACCOUNT,
  REVERSE_CHARGE_ACCOUNTS,
  COMMISSION_REGIMES,
  DEFAULT_COMMISSION_REGIME,
  REGIME_ACCOUNT_ROLES,
  REGIME_LABELS,
  DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT,
  DISCOUNT_ACCOUNT,
  TIP_ACCOUNT,
  PLATFORM_PENALTY_ACCOUNT,
  BUCKET_TO_ACCOUNT,
  REFUND_BUCKET_TO_ACCOUNT,
  vatAccountForRate,
  accountLabel,
  commissionAccountLabel,
  CLIENT_ACCOUNT_NAME_CHARS,
  buildClientAccount,
  RECOGNISE_REVENUE_ON,
  SALES_JOURNAL_CODE,
  PLAN_DEFAULTS,
  planMapper,
};
