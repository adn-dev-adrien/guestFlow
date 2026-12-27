// specs/pricing/pricing-components.md §3 rule 66 — the static guards that name their patterns, their home and, for the
// exporters, their scope. Shared by `no-duplicate-formulas.unit.test.js` (which judges the hits against the allow-lists
// of `fixtures/no-duplicate-formulas/`) and by the script that regenerates those lists.
//
// vat        the TTC to HT / VAT cut exists once, in `domains/pricing/utils/pricing/vat/` (rules 61-62)
// platform-payment  what a platform pays out is computed once, in `platformPayment.js` (rule 70)
// refunds    every refund cap, trop-perçu and requalification figure lives in `domains/pricing/utils/pricing/refunds/` (rule 72)
// money      no rounding helper defined outside `money.js` (rule 38: PR C merges the copies once the replay proves it)
// dates      no module compares dates to decide a stay phase or a collection moment outside `stayClock*` (rule 45)
// hourly     the hourly grid (`priceRange`, band arithmetic) exists once, in the hourly family
// families   the per-type multiplier (`getTypeMultiplier`, persons × nights) exists once, under `articles/`
// exporters  no accounting exporter imports `vat/`, `articles/` or the pipeline (rule 63): it reads neutral entries
// A path of the plugin folders is built, not written: these are repository paths to classify, not files the test reads
// (plugin-removal-matrix).
const plugin = (id, ...rest) => ['plugins/' + id, ...rest].join('/'); // eslint-disable-line prefer-template

// A guard is a list of rules (a pattern and a probe line it must catch), a home (where the formula may live) and, for
// the exporters, a scope. `removedBy(file, text)` gives the PR a new entry waits for, `reason(file, text)` why the copy is
// still there. The patterns are shapes (parentheses, variable names and spacing vary), never one spelling.
const MONEY_NAMES = '(round2|roundMoney|roundCents|toCents|fromCents|cents|euros)';

const GUARDS = [
  {
    name: 'vat',
    isHome: (file) => file.startsWith('domains/pricing/utils/pricing/vat/') || file === 'shared/colorContrast.js', // the sRGB luminance divides by 1.055, not a VAT rate
    rules: [
      { re: /\/\s*(\(\s*)+100\s*\+/, probe: ['const share = ttc * (rate / (100 + rate));', 'const ht = ttc / ((100 + rate) / 100);'] },
      { re: /\*\s*10\s*\)?\s*\/\s*11\b|\*\s*20\s*\)?\s*\/\s*120\b/, probe: ['const vat = ttc * 10 / 11;', 'const vat = round2((ttc * 20) / 120);'] },
      { re: /\*\s*\(?\s*\w*[rR]ate\w*\s*\/\s*\(?\s*100/, probe: 'const vat = amount * vatRate / 100;' },
      { re: /\/\s*\(\s*1\s*\+\s*[\w.]*[rR]ate[\w.]*\s*\/\s*100\s*\)/, probe: 'const net = ttc / (1 + vatRate / 100);' },
      { re: /\/\s*\(\s*1\s*\+[^;]*\/\s*100/, probe: 'const net = ttc / (1 + (Number(quote.vatPercentageAccommodation || 0) / 100));' },
      { re: /\b1\s*\+\s*\(?[^;]*[pP]ercent[^;]*\/\s*100/, probe: 'const factor = 1 + (vatPercent / 100);' },
      { re: /\b1\s*\+\s*\(?\s*[\w.]*[rR]ate[\w.]*\s*\/\s*100/, probe: 'const factor = 1 + (taxRate / 100);' },
      { re: /[rR]ate[\w.]*\s*\/\s*\(\s*[\w.]*[rR]ate[\w.]*\s*\+\s*100\s*\)/, probe: 'const part = vatRate / (vatRate + 100);' },
      { re: /(?<!\d(px|em|rem)\s*)\/\s*1\.(055|021|10?|20?)\b(?!\d)/, probe: ['const ht = ttc / 1.2;', 'const ht = ttc / 1.20;', 'const ht = ttc / 1.10;'] },
      { re: /(\w+)\s*-\s*\1\s*\/\s*\(\s*1\s*\+/, probe: 'const vat = amount - amount / (1 + t);' },
    ],
    // The departmental surcharge of the tourist tax is a percentage on top of the municipal tax, not a VAT.
    skip: (file, text) => /departmentPercentage/.test(text),
    removedBy: (file) => (file.startsWith(`${plugin('online-payment')}/`) ? 'PR C' : 'PR B'),
    reason: (file) => (file.startsWith(`${plugin('online-payment')}/`)
      ? 'the Qonto invoice line keeps its own TTC to HT cut until PR C switches it (lead decision: no Qonto change in PR A)'
      : 'a reader of the VAT split that PR B switches to the vat/ component (finance, tourist tax, devis PDF, accounting export)'),
  },
  {
    name: 'platform-payment',
    isHome: (file) => file === 'domains/pricing/utils/pricing/platformPayment.js',
    rules: [
      { re: /\bgross\s*-\s*\w*[pP]ayout/, probe: 'const commission = gross - payout - tax;' },
      { re: /\bdepositAmount\)?\s*-\s*(Number\()?[\w.]*acompteCommission/, probe: 'net = Number(depositAmount) - acompteCommission;' },
      { re: /-\s*\w*[tT]ax\s*-\s*acompteCommission/, probe: 'raw = gross - newPayout - tax - acompteCommission;' },
      { re: /-\s*acompteCommission\s*-\s*\w*[tT]ax/, probe: 'raw = gross - commission - acompteCommission - tax;' },
      { re: /platformGrossAmount[\s\S]{0,80}depositAmount[\s\S]{0,40}balanceAmount/, probe: 'const g = row.platformGrossAmount ?? (row.depositAmount + row.balanceAmount);' },
      { re: /\brent\s*-\s*[\w.]*netRent/, probe: 'const commission = rent - netRent;' },
      { re: /\bgrossAmount\s*-\s*[\w.]*payoutAmount/, probe: 'const withheld = grossAmount - booking.payoutAmount;' },
      { re: /[pP]ayout\w*\s*\+\s*(Math\.max\(\s*0\s*,\s*)?\(?\s*[\w.()]*[pP]enalt/, probe: 'const total = payout + Math.max(0, penalty);' },
      { re: /[pP]enalt\w*\s*\+\s*[\w.()]*[pP]ayout/, probe: 'const total = penalty + payoutAmount;' },
      { re: /acompteCommission\s*\+\s*[\w.()]*(solde|balance)\w*Commission|(solde|balance)\w*Commission\s*\+\s*[\w.()]*acompteCommission/, probe: 'const total = acompteCommission + soldeCommission;' },
      { re: /\btotalPlatformCommission\s*[:=]\s*round2\(/, probe: 'const totalPlatformCommission = round2(a + b);' },
    ],
    removedBy: (file) => (/expectedReceipts|ficheWriter|gites-de-france-intake|reservationLedger/.test(file) ? 'PR C' : 'PR B'),
    reason: (file) => (/expectedReceipts|ficheWriter|gites-de-france-intake|reservationLedger/.test(file)
      ? 'a reconciliation, intake or ledger reader of the payout figures that PR C routes through platformPayment.js'
      : 'a penalty, cancellation or settlement figure that PR B routes through platformPayment.js'),
  },
  {
    name: 'refunds',
    // `settlement.js` hosts `scheduleExcess` only: SCHEDULE's two quote keys read the receipts and no pricing unit may import REFUNDS (rule 72).
    isHome: (file) => file.startsWith('domains/pricing/utils/pricing/refunds/') || file === 'domains/pricing/utils/pricing/settlement.js',
    rules: [
      { re: /REFUND_EXCEEDS_\w+/, probe: "throw new Error('REFUND_EXCEEDS_SALE');" },
      { re: /\b(excessCents|duplicateCents)\s*[:=]/, probe: 'const excessCents = paid - due;' },
      { re: /\b(indemnityLeftTtc|saleLeftTtc|cashLeftTtc)\s*[:=]/, probe: 'const saleLeftTtc = sale - kept;' },
      { re: /\b(overCollectedTtc|scheduleOverCollectedTtc|complementCollectedExcess)\s*[:=]/, probe: 'const overCollectedTtc = paid - due;' },
      { re: /\bSUM\([^)]*(totalTtc|amountTtc)/, probe: "db.prepare('SELECT SUM(amountTtc) FROM refunds')" },
      { re: /\b(keptFromGuest|writtenOffBalance):\s*round2\(/, probe: 'keptFromGuest: round2(kept),' },
      { re: /\brefundOwed\s*:\s*true|\brefundCents\s*:\s*excess/, probe: 'return { refundOwed: true };' },
      // Loop t2 B2-4 — what a document line holds beyond what it asks (the money a refund or a lowered row can take from it) is REFUNDS' `refundRowsOfDocument`.
      { re: /\bsettledCents\)?\s*-\s*(?:whole\()?[\w.]*\bdueCents\b/, probe: ['const take = Math.min(left, Math.max(0, line.settledCents - line.dueCents));', 'whole(line.settledCents) - whole(line.dueCents)'] },
    ],
    // PR B delivered the trop-perçu, the caps and the postes on the allocations (rules 72-76). What stays is read-model SQL (PR C).
    removedBy: () => 'PR C',
    reason: (file, text, pr) => `a refund sum or cap outside refunds/: ${pr || 'PR C'} routes the finance pages and the cancellation figures through the component`,
  },
  {
    name: 'money',
    isHome: (file) => file === 'shared/money.js',
    rules: [
      {
        re: new RegExp(`\\bfunction\\s+${MONEY_NAMES}\\s*\\(|\\b(const|let|var)\\s+${MONEY_NAMES}\\s*=\\s*(async\\s*)?(\\([^)]*\\)|\\w+)\\s*=>|\\b(const|let|var)\\s+${MONEY_NAMES}\\s*=\\s*function`),
        probe: 'const round2 = (n) => Math.round(n * 100) / 100;',
      },
      { re: /\b(function|const)\s+roundHalfAway\b/, probe: 'const roundHalfAway = (n) => n;' },
      { re: /Math\.round\([^;]*\*\s*(100|1e2)\)\s*\/\s*(100|1e2)/, probe: ['return Math.round((a + b) * 100) / 100;', 'return Math.round(x * 1e2) / 1e2;'] },
      // Only the rounding back to a number is a formula; `x.toFixed(2)` left as a string is display formatting and stays out.
      { re: /\b(Number|parseFloat)\(\s*[^;]*\.toFixed\(\s*2\s*\)\s*\)|(^|[=(,:?]\s*)\+\s*[\w.()]+\.toFixed\(\s*2\s*\)/, probe: ['return Number(x.toFixed(2));', 'const v = parseFloat((a * b).toFixed(2));', 'const v = +total.toFixed(2);'] },
    ],
    removedBy: () => 'PR C',
    reason: () => 'a private rounding or cents helper: rule 38, PR C merges the copies once the replay proves each tie rule',
  },
  {
    name: 'dates',
    isHome: (file) => /(^|\/)stayClock[^/]*\.js$/.test(file),
    rules: [
      { re: /\b(startDate|arrivalDate|start_date)\b[^;\n]*\s(<=|<|>=|>)\s*[\w.]*([tT]oday\w*|getTodayIsoDate\(\))/, probe: ['const locked = Boolean(row && row.startDate && row.startDate <= today);', 'const started = row.arrivalDate < todayIso;'] },
      { re: /[\w.]*([tT]oday\w*|getTodayIsoDate\(\))\s*(<=|<|>=|>)\s*[\w.]*(startDate|arrivalDate|start_date)\b/, probe: 'const started = today >= r.start_date;' },
      { re: /\bhasGuestArrived\b/, probe: 'if (hasGuestArrived(row, now)) lock();' },
      { re: /\bisArrivalNotMarked\b/, probe: 'if (isArrivalNotMarked(row)) warn();' },
      { re: /\bfunction\s+isCheckoutDone\b/, probe: 'function isCheckoutDone(row, now) {}' },
      { re: /\bsasLockReason\(\s*\{\s*dateIso/, probe: 'sasLockReason({ dateIso, row });' },
    ],
  },
  {
    name: 'hourly',
    isHome: (file) => file === plugin('hourly-resources', 'hourlyPricing.js') || file === plugin('hourly-resources', 'hourlyFamily.js'),
    rules: [
      { re: /\bpriceRange\s*\(/, probe: 'price: priceRange(slot.start, slot.end, rate),' },
      { re: /\b(hourlyEveningRate|eveningRate|hourlyExternalEveningRate)\s*\*/, probe: 'const extra = eveningRate * hours;' },
      { re: /\*\s*[\w.]*(hourlyEveningRate|eveningRate)\b/, probe: 'const extra = hours * eveningRate;' },
    ],
  },
  {
    name: 'families',
    // The person × night arithmetic of the tourist tax is TOURIST TAX's own (rule 3): its `personNights` and `unitFromTotal`, and the
    // step that feeds them (Q-B11). `domains/pricing/utils/pricing.js` only re-exports the head's multiplier under its SDK name (removing it is a
    // MAJOR bump). `sasUpsellOptionMigration` is a frozen one-shot migration: it never depends on a live quote.
    isHome: (file) => file.startsWith('domains/pricing/utils/pricing/articles/') || file === 'domains/pricing/utils/pricing/touristTax.js'
      || file === 'domains/pricing/utils/pricing/steps/touristTax.js' || file === 'domains/pricing/utils/pricing.js' || file === 'migrations/sasUpsellOptionMigration.js',
    rules: [
      { re: /\bgetTypeMultiplier\b/, probe: 'const multiplier = getTypeMultiplier(priceType, persons, nights);' },
      { re: /\b(persons|guests|nbPersons)\s*\*\s*(nights|nbNights)\b|\b(nights|nbNights)\s*\*\s*(persons|guests|nbPersons)\b/, probe: ['const units = nights * persons;', 'const units = persons * nights;'] },
      { re: /\b\w*([aA]dults?|[gG]uests?|[pP]ersons?)\w*\s*\*\s*\w*[nN]ights?\w*\b|\b\w*[nN]ights?\w*\s*\*\s*\w*([aA]dults?|[gG]uests?|[pP]ersons?)\w*\b/, probe: ['const units = adults * nights;', 'const units = nbNights * extraGuests;'] },
    ],
  },
  {
    name: 'exporters',
    isHome: () => false,
    scope: (file) => (file.startsWith(`${plugin('accounting-export')}/`) || file.startsWith('domains/finance/utils/accounting/exporters/')) && !file.includes('/tests/'),
    rules: [
      { re: /require\(\s*['"][^'"]*\/vat(\/[^'"]*)?['"]\s*\)/, probe: "const { vatOf } = require('../../domains/pricing/utils/pricing/vat');" },
      { re: /require\(\s*['"][^'"]*\/articles(\/[^'"]*)?['"]\s*\)/, probe: "const articles = require('../../domains/pricing/utils/pricing/articles');" },
      { re: /require\(\s*['"][^'"]*pricing\/(pipelines?|compose|steps\/[^'"]*)['"]\s*\)/, probe: "const { compose } = require('../../domains/pricing/utils/pricing/compose');" },
      { re: /require\(\s*['"][^'"]*utils\/pricing(\.js|\/index(\.js)?)?['"]\s*\)/, probe: "const { roundMoney } = require('../../domains/pricing/utils/pricing');" },
    ],
  },
];

for (const guard of GUARDS) guard.patterns = guard.rules.map((rule) => rule.re);

// architecture-boundaries rule 16 (loop dec3 architecture-4): the browser is read too, by the guards of the formulas that must not come back in it.
// `home` is the client's own place for the formula (display formatting); `notClean` the files that still hold a copy, each with the number it holds
// (instead of an allow-list entry per line): a NEW copy in any client file fails. Each leaves when its page is touched.
const CLIENT_FILE = (f) => `client/src/${f}`;
const CLIENT_GUARDS = {
  money: {
    home: [CLIENT_FILE('utils/formatters.js')],
    // Roundings and cents conversions of what is typed or shown: the field's own calculator, a tender line, a payout, a season price, a percent label.
    notClean: {
      'components/ArithmeticTextField.jsx': 1,
      'components/TenderLines.jsx': 2,
      'components/reservation/PaymentMarkForm.jsx': 2,
      'components/reservation/PlatformStatementEditor.jsx': 1,
      'pages/PropertyPricingSeasonsPage.jsx': 2,
      'pages/options/optionForm.js': 1,
      [plugin('gift-vouchers', 'CampaignEditor.jsx')]: 1,
      [plugin('hourly-resources', 'ResourceBookingMoney.jsx')]: 1,
      [plugin('meetch', 'MeetchInsuranceStatus.jsx')]: 1,
      [plugin('meetch', 'SettingsMeetchSection.jsx')]: 2,
    },
  },
  // The fiche's « past new reservation » hint and the save's past-date check: UX hints with a server twin.
  dates: { home: [], notClean: { 'pages/reservation/deriveFicheView.jsx': 1, 'pages/reservation/useFicheSave.js': 1 } },
  // The unit multiplier of an option line is served by the quote (`unitMultiplier`): the browser holds no copy.
  families: { home: [], notClean: {} },
};
// `notClean` maps each excused file to the number of copies it holds today: one more is a new copy and fails.
for (const guard of GUARDS) {
  guard.client = CLIENT_GUARDS[guard.name] || null;
  if (guard.client) guard.client.notClean = Object.fromEntries(Object.entries(guard.client.notClean).map(([file, count]) => [CLIENT_FILE(file), count]));
}

// The PR that empties each list (rule 66: the lists must be empty at the end of PR C).
// Rule 45's table of today's call sites, by file: B moves the decisions of the fiche, the mid-stay window, the checkout and
// the SAS; C the lock, the lists, the guest app, the intakes and the module `arrivalMoment`. Date-window checks of an entered
// date and slot logic that the pattern also meets are listed with C, where each one is judged.
const DATES_IN_B = Object.freeze([
  'domains/reservations/models/reservationsModel.js', 'domains/reservations/utils/midStayExtrasWindow.js', 'domains/reservations/utils/endOfStayCheckout.js', plugin('sas', 'controller.js'),
  'domains/reservations/utils/sasEditWindow.js', 'domains/reservations/utils/receptionView.js', // the SAS lock reason that row of the table calls
]);
const datesRemovedBy = (file, text) => {
  if (file === 'domains/reservations/controllers/reservationsController.js') return /pastReservationLocked|const started\b/.test(text) ? 'PR C' : 'PR B';
  return DATES_IN_B.includes(file) ? 'PR B' : 'PR C';
};

const REMOVED_BY = Object.freeze({
  dates: datesRemovedBy,
  hourly: () => 'PR B', // rules 24-26: the evening supplement is identical from the shop, the SAS and the fiche
  families: () => 'PR B', // rules 47-49: every seller prices through the Articles head
  exporters: () => 'PR B', // rule 63: exporters read neutral entries
});
const REASONS = Object.freeze({
  dates: (file, text) => (/pastReservationLocked|const started\b/.test(text) && file === 'domains/reservations/controllers/reservationsController.js'
    ? 'a started-stay refusal that PR C judges with the lists'
    : 'a call site of rule 45\'s table: the decision moves behind the stay clock in the PR named here'),
  hourly: () => 'the hourly grid is read by the shop, the SAS and the fiche until PR B routes them through the family',
  families: () => 'a seller that multiplies by persons and nights itself until PR B routes it through the Articles head',
  exporters: () => 'an exporter that reaches a pricing module: it reads neutral entries from PR B on',
});

const removedByOf = (guard, file, text) => (guard.removedBy || REMOVED_BY[guard.name])(file, text);
const reasonOf = (guard, file, text, pr) => (guard.reason || REASONS[guard.name])(file, text, pr);

module.exports = { GUARDS, removedByOf, reasonOf, plugin };
