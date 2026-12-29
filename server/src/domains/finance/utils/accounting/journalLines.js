/**
 * The neutral role lines of a journal entry (specs/pricing/pricing-components.md §3 rule 63).
 *
 * `entryLines(entry, splitFrom)` answers what an entry books, with no account number and no CSV column:
 *   { role, side: 'debit' | 'credit', amountCents, vatRate?, vatCents?, account? }
 * `role` is `customer`, `revenue:<class>` (`accommodation`, `options`, `customOptions`, `resources`, `activities`,
 * `compensation`, `indemnity`, `insuranceCommission`, `discount`, `tip`, `closing`), `vat:<rate>`, `touristTax`, `insurancePremium` (the premium of a processor-priced insurance, collected for the insurer), `commission`, `commissionVat`, `commissionVatSelf` and
 * `commissionVatDue` (the self-assessment of an EU platform's commission, specs/platforms/platform-host-statement-and-commission-vat.md rule 15),
 * `penalty`, or the Mollie journal's `mollieDebit` / `mollieClearing`. `account` is present only when the entry itself pins one (a configured compensation account, a platform's
 * commission account, the account a closing refund found left on the stay's books). An exporter maps the roles to its own
 * accounts and columns; the amounts, the VAT split and the rounding residue are decided here, once.
 *
 * The lines come out in the order the CSV journal has always written its rows, and every amount is the cent value of the
 * euro figure the journal used to print, so the CSV bytes do not move.
 */

const { bookedBucketSplit, netOfTtc, TTC_SPLIT_FALLBACK } = require('../../../pricing/utils/legacyBucketSplit');
const { roundMoneyOrZero: round2, toCentsStrict } = require('../../../../shared/money');

// `create({ accountPlan })` — only the plan's bucket table, to know which buckets book revenue.
function create({ accountPlan }) {
  const {
    BUCKET_TO_ACCOUNT, REVENUE_ACCOUNTS, vatAccountForRate, PASS_THROUGH_ACCOUNTS, DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT,
    DISCOUNT_ACCOUNT, TIP_ACCOUNT, PLATFORM_PENALTY_ACCOUNT, REVERSE_CHARGE_ACCOUNTS,
  } = accountPlan;

  // The account a role line books on, in the engine's default plan: a line that carries its own account keeps it, a revenue
  // class maps to its account, the VAT to the account of its rate (the operator's plan renames them afterwards).
  const CLASS_ACCOUNTS = {
    ...BUCKET_TO_ACCOUNT,
    activities: REVENUE_ACCOUNTS.ACTIVITIES,
    insuranceCommission: REVENUE_ACCOUNTS.INSURANCE_COMMISSION,
    catering: BUCKET_TO_ACCOUNT.options,
    compensation: DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT,
    indemnity: DEFAULT_CANCELLATION_COMPENSATION_ACCOUNT,
    discount: DISCOUNT_ACCOUNT,
    tip: TIP_ACCOUNT,
  };
  // `plan.drinksRevenueAccount` is the accountant's account for the drinks sold outside a stay; no default is invented (outside-visit spec rule 43).
  function accountOf(line, customerAccount, plan = null) {
    if (line.role === 'customer') return customerAccount;
    if (line.account) return line.account;
    if (line.role === 'revenue:drinks') return (plan && plan.drinksRevenueAccount) || undefined;
    if (line.role.startsWith('revenue:')) return CLASS_ACCOUNTS[line.role.slice('revenue:'.length)];
    if (line.role.startsWith('vat:')) return vatAccountForRate(line.vatRate);
    if (line.role === 'touristTax') return PASS_THROUGH_ACCOUNTS.TOURIST_TAX;
    if (line.role === 'insurancePremium') return PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM;
    if (line.role === 'penalty') return PLATFORM_PENALTY_ACCOUNT;
    if (line.role === 'commissionVatSelf') return REVERSE_CHARGE_ACCOUNTS.DEDUCTIBLE;
    if (line.role === 'commissionVatDue') return REVERSE_CHARGE_ACCOUNTS.DUE;
    return undefined;
  }

  const line = (role, side, euros, extra = {}) => ({ role, side, amountCents: toCentsStrict(euros), ...extra });

  // Absorbs the cent residue of a group of lines on its last line, so the lines balance the other side to the cent.
  const absorbResidue = (amounts, target) => {
    if (amounts.length === 0) return;
    const residue = round2(target - round2(amounts.reduce((a, l) => a + l.amount, 0)));
    if (residue !== 0) amounts[amounts.length - 1].amount = round2(amounts[amounts.length - 1].amount + residue);
  };

  // Cancellation-insurance rule 36 — the premium is collected for the insurer, like the tourist tax: its own role, never `revenue:`, so no reader counts it as turnover.
  const revenueOf = (r) => line(r.name === 'insurancePremium' ? 'insurancePremium' : `revenue:${r.name}`, r.side, r.amount, { vatRate: r.rate, ...(r.vatCents != null ? { vatCents: r.vatCents } : {}), ...(r.account ? { account: r.account } : {}) });
  const vatOf = (v, side) => line(`vat:${v.rate}`, side, v.amount, { vatRate: v.rate });

  function saleLines(entry, splitFrom) {
    const grossDebitTtc = round2(entry.encaissementTtc);
    const netDebitTtc = entry.encaissementNetTtc != null ? round2(entry.encaissementNetTtc) : grossDebitTtc;
    const taxTtc = round2(entry.taxTtc || 0);
    const commission = entry.commission || null;

    const revenue = [];
    const vatByRate = new Map();
    for (const bucket of entry.buckets) {
      if (!BUCKET_TO_ACCOUNT[bucket.name]) continue;
      const rate = Number(bucket.ratePercent) || 0;
      const { ht, vat } = bookedBucketSplit(entry, bucket, splitFrom);
      if (ht > 0) revenue.push({ name: bucket.name, side: 'credit', amount: ht, rate, vatCents: toCentsStrict(vat) });
      if (vat > 0) vatByRate.set(rate, (vatByRate.get(rate) || 0) + vat);
    }
    const vats = [...vatByRate.entries()].map(([rate, amount]) => ({ rate, amount: round2(amount) }));
    // Rule 19 — a tax that fell after it was collected is booked on the complement as a debit of the tax account.
    const taxes = taxTtc > 0 ? [{ amount: taxTtc }] : [];
    const taxFall = taxTtc < 0 ? [{ amount: taxTtc }] : [];
    absorbResidue([...revenue, ...vats, ...taxes, ...taxFall], grossDebitTtc);

    const commissions = [];
    if (commission && commission.ttc > 0) {
      if (commission.ht > 0) commissions.push({ role: 'commission', account: commission.account, amount: round2(commission.ht), regime: commission.regime });
      if (commission.hasVat && commission.vat > 0) commissions.push({ role: 'commissionVat', account: commission.vatAccount, amount: round2(commission.vat) });
      const debitResidue = round2(grossDebitTtc - round2(netDebitTtc + commissions.reduce((a, l) => a + l.amount, 0)));
      if (debitResidue !== 0 && commissions.length > 0) commissions[commissions.length - 1].amount = round2(commissions[commissions.length - 1].amount + debitResidue);
    }

    // Rule 15 — an EU commission is assessed by us: the VAT is deductible and due for the same amount, so the entry stays balanced.
    const selfAssessed = commission && commission.selfAssessed > 0 ? round2(commission.selfAssessed) : 0;
    const selfAssessment = selfAssessed > 0 ? [line('commissionVatSelf', 'debit', selfAssessed), line('commissionVatDue', 'credit', selfAssessed)] : [];

    return [
      line('customer', 'debit', netDebitTtc),
      ...commissions.map((c) => line(c.role, 'debit', c.amount, { account: c.account, ...(c.regime ? { regime: c.regime } : {}) })),
      ...selfAssessment,
      ...revenue.map(revenueOf),
      ...vats.map((v) => vatOf(v, 'credit')),
      ...taxes.map((t) => line('touristTax', 'credit', t.amount)),
      ...taxFall.map((t) => line('touristTax', 'debit', -t.amount)),
    ];
  }

  function refundLines(entry) {
    const creditTtc = round2(entry.encaissementTtc);
    const closing = entry.closing || null;
    const closingTax = closing ? closing.find((leg) => leg.role === 'touristTax') : null;
    const taxTtc = closing ? round2(closingTax ? closingTax.amount : 0) : round2(entry.taxTtc || 0);

    const revenue = [];
    const vatByRate = new Map();
    for (const leg of closing || []) {
      if (leg.role === 'revenue') revenue.push({ name: 'closing', side: 'debit', account: leg.account, amount: round2(leg.amount), rate: Number(leg.ratePercent) || 0 });
      // Cancellation-insurance rule 37 — the premium a sale left on the third-party account is given back there, no VAT.
      if (leg.role === 'insurancePremium') revenue.push({ name: 'insurancePremium', side: 'debit', account: leg.account, amount: round2(leg.amount), rate: 0 });
      if (leg.role === 'vat') vatByRate.set(Number(leg.ratePercent) || 0, round2((vatByRate.get(Number(leg.ratePercent) || 0) || 0) + leg.amount));
    }
    for (const bucket of closing ? [] : entry.buckets || []) {
      if (!BUCKET_TO_ACCOUNT[bucket.name]) continue;
      const ht = round2(bucket.ht || 0);
      const vat = round2(bucket.vat || 0);
      const rate = Number(bucket.ratePercent) || 0;
      if (ht > 0) revenue.push({ name: bucket.name, side: 'debit', amount: ht, rate });
      if (vat > 0) vatByRate.set(rate, (vatByRate.get(rate) || 0) + vat);
    }
    const indemnity = entry.indemnity || null;
    if (indemnity) {
      const ht = round2(indemnity.ht || 0);
      const rate = Number(indemnity.ratePercent) || 0;
      if (ht > 0) revenue.push({ name: 'indemnity', side: 'debit', amount: ht, rate, ...(indemnity.account ? { account: indemnity.account } : {}) });
      const vat = round2(indemnity.vat || 0);
      if (vat > 0) vatByRate.set(rate, (vatByRate.get(rate) || 0) + vat);
    }
    const vats = [...vatByRate.entries()].map(([rate, amount]) => ({ rate, amount: round2(amount) }));
    const taxes = taxTtc > 0 || (closing && taxTtc !== 0) ? [{ amount: taxTtc }] : [];
    absorbResidue([...revenue, ...vats, ...taxes], creditTtc);

    // A negative leg of a closing refund (the tax a sale left in credit) is a credit, never a negative debit.
    const sided = (role, amount, extra) => (amount < 0 ? line(role, 'credit', -amount, extra) : line(role, 'debit', amount, extra));
    return [
      line('customer', 'credit', creditTtc),
      ...revenue.map((r) => (r.amount < 0 ? revenueOf({ ...r, side: 'credit', amount: -r.amount }) : revenueOf(r))),
      ...vats.map((v) => sided(`vat:${v.rate}`, v.amount, { vatRate: v.rate })),
      ...taxes.map((t) => sided('touristTax', t.amount, {})),
    ];
  }

  function compensationLines(entry) {
    const config = entry.compensation || {};
    const debitTtc = round2(entry.encaissementTtc);
    const rate = Number(config.ratePercent) || 0;
    const ht = round2(config.ht != null ? config.ht : debitTtc);
    const credits = [];
    if (ht > 0) credits.push({ kind: 'revenue', amount: ht });
    const vat = round2(config.vat || 0);
    if (vat > 0) credits.push({ kind: 'vat', amount: vat });
    absorbResidue(credits, debitTtc);
    return [
      line('customer', 'debit', debitTtc),
      ...credits.map((c) => (c.kind === 'revenue'
        ? line('revenue:compensation', 'credit', c.amount, { vatRate: rate, ...(config.account ? { account: config.account } : {}) })
        : vatOf({ rate, amount: c.amount }, 'credit'))),
    ];
  }

  function discountLines(entry) {
    const ttc = round2(entry.encaissementTtc);
    const rate = Number(entry.discount?.ratePercent) || 0;
    const ht = round2(entry.discount?.ht != null ? entry.discount.ht : ttc);
    const debits = [];
    if (ht > 0) debits.push({ kind: 'revenue', amount: ht });
    const vat = round2(entry.discount?.vat || 0);
    if (vat > 0) debits.push({ kind: 'vat', amount: vat });
    absorbResidue(debits, ttc);
    return [
      ...debits.map((d) => (d.kind === 'revenue'
        ? line('revenue:discount', 'debit', d.amount, { vatRate: rate, ...(entry.discount?.account ? { account: entry.discount.account } : {}) })
        : vatOf({ rate, amount: d.amount }, 'debit'))),
      line('customer', 'credit', ttc),
    ];
  }

  // Rule 19 (D-L2-12) — a collected tax that fell with no later collection: no money moves. The tax account is debited and the stay's revenue credited
  // (its own accounts, rates and VAT split, carried by the entry's buckets); an entry that undoes a fall mirrors the sides.
  function taxFallLines(entry) {
    const ttc = round2(entry.encaissementTtc);
    const revenueSide = entry.reversed ? 'debit' : 'credit';
    const revenue = [];
    const vatByRate = new Map();
    for (const bucket of entry.buckets || []) {
      if (!BUCKET_TO_ACCOUNT[bucket.name]) continue;
      const rate = Number(bucket.ratePercent) || 0;
      const ht = round2(bucket.ht || 0);
      const vat = round2(bucket.vat || 0);
      if (ht > 0) revenue.push({ name: bucket.name, side: revenueSide, amount: ht, rate, vatCents: toCentsStrict(vat) });
      if (vat > 0) vatByRate.set(rate, (vatByRate.get(rate) || 0) + vat);
    }
    const vats = [...vatByRate.entries()].map(([rate, amount]) => ({ rate, amount: round2(amount) }));
    absorbResidue([...revenue, ...vats], ttc);
    return [
      line('touristTax', entry.reversed ? 'credit' : 'debit', ttc),
      ...revenue.map(revenueOf),
      ...vats.map((v) => vatOf(v, revenueSide)),
    ];
  }

  function tipLines(entry) {
    const ttc = round2(entry.encaissementTtc);
    return [
      line('customer', 'debit', ttc),
      line('revenue:tip', 'credit', ttc, { vatRate: 0, ...(entry.tipAccount ? { account: entry.tipAccount } : {}) }),
    ];
  }

  function penaltyLines(entry) {
    const ttc = round2(entry.encaissementTtc);
    return [
      line('penalty', 'debit', ttc, entry.penaltyAccount ? { account: entry.penaltyAccount } : {}),
      line('customer', 'credit', ttc),
    ];
  }

  // specs/plugins/meetch-cancellation-insurance.md rule 39 — the commission lowers what is owed to the insurer and is revenue without VAT;
  // one given back is the same two lines mirrored.
  function insuranceCommissionLines(entry) {
    const amount = round2(entry.encaissementTtc);
    const [owed, earned] = entry.reversed ? ['credit', 'debit'] : ['debit', 'credit'];
    return [line('insurancePremium', owed, amount), line('revenue:insuranceCommission', earned, amount, { vatRate: 0 })];
  }

  // A document of the core (rule 74): one revenue line per VAT class and one VAT line per rate, from the TTC the payments of the day allocated
  // to its lines on the books; the rounding cent lands on the last credit like every other entry. Its avoir (outside-visit rule 49) is the same
  // lines with the sides mirrored, as a stay's refund mirrors its receipt.
  function documentLines(entry, { mirrored = false } = {}) {
    const ttc = round2(entry.encaissementTtc);
    const revenue = [];
    const vatByRate = new Map();
    for (const group of entry.groups) {
      const groupTtc = group.ttcCents / 100;
      const vat = group.vatCents / 100;
      const ht = round2(groupTtc - vat);
      if (ht > 0) revenue.push({ name: group.vatClass, side: 'credit', amount: ht, rate: group.rate, vatCents: group.vatCents });
      if (vat > 0) vatByRate.set(group.rate, round2((vatByRate.get(group.rate) || 0) + vat));
    }
    const vats = [...vatByRate.entries()].map(([rate, amount]) => ({ rate, amount }));
    absorbResidue([...revenue, ...vats], ttc);
    if (mirrored) {
      return [line('customer', 'credit', ttc), ...revenue.map((r) => revenueOf({ ...r, side: 'debit' })), ...vats.map((v) => vatOf(v, 'debit'))];
    }
    return [line('customer', 'debit', ttc), ...revenue.map(revenueOf), ...vats.map((v) => vatOf(v, 'credit'))];
  }

  function standaloneLines(entry) {
    // Outside-visit rule 50 — a link surplus kept is a tip, booked like a stay's.
    if (entry.standaloneRole === 'tip') return tipLines(entry);
    if (Array.isArray(entry.groups)) return documentLines(entry, { mirrored: entry.standaloneRole === 'refund' });
    const ttc = round2(entry.encaissementTtc);
    const rate = entry.vatRatePercent === null || entry.vatRatePercent === undefined ? 0 : Number(entry.vatRatePercent);
    const ht = netOfTtc(ttc, rate);
    const vat = round2(ttc - ht);
    // A refund of a sale booked at one rate (a plugin's avoir with no VAT groups) mirrors that sale's lines.
    if (entry.standaloneRole === 'refund') {
      return [
        line('customer', 'credit', ttc),
        line('revenue:activities', 'debit', ht, { vatRate: rate }),
        ...(vat > 0 ? [vatOf({ rate, amount: vat }, 'debit')] : []),
      ];
    }
    return [
      line('customer', 'debit', ttc),
      line('revenue:activities', 'credit', ht, { vatRate: rate }),
      ...(vat > 0 ? [vatOf({ rate, amount: vat }, 'credit')] : []),
    ];
  }

  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 28 — the Mollie journal: a paid link debits the clearing account
  // (what Mollie owes) and credits the client; a reconciled credit debits the bank, a settlement's costs the fee account, both
  // crediting the clearing account. Two lines of one amount, on the accounts the entry carries (`mollieAccounts`).
  function mollieLines(entry) {
    const ttc = round2(entry.amount);
    const accounts = entry.mollieAccounts || {};
    if (entry.mollieKind === 'link') {
      return [line('mollieDebit', 'debit', ttc, { account: accounts.clearing }), line('customer', 'credit', ttc)];
    }
    // A refund Mollie made: the client is owed it back, Mollie no longer owes it to us.
    if (entry.mollieKind === 'refund') {
      return [line('customer', 'debit', ttc), line('mollieClearing', 'credit', ttc, { account: accounts.clearing })];
    }
    const debitAccount = entry.mollieKind === 'credit' ? accounts.bank : accounts.fee;
    return [line('mollieDebit', 'debit', ttc, { account: debitAccount }), line('mollieClearing', 'credit', ttc, { account: accounts.clearing })];
  }

  /** The role lines of one entry, in the order the journal writes them. */
  function entryLines(entry, { splitFrom = TTC_SPLIT_FALLBACK } = {}) {
    switch (entry && entry.direction) {
      case 'refund': return refundLines(entry);
      case 'compensation': return compensationLines(entry);
      case 'discount': return discountLines(entry);
      case 'tip': return tipLines(entry);
      case 'penalty': return penaltyLines(entry);
      case 'insuranceCommission': return insuranceCommissionLines(entry);
      case 'taxFall': return taxFallLines(entry);
      case 'standalone': return standaloneLines(entry);
      case 'mollie': return mollieLines(entry);
      default: return saleLines(entry, splitFrom);
    }
  }

  return { entryLines, accountOf };
}

module.exports = { create };
