/**
 * What GuestFlow expects to find on the bank account (specs/accounting/qonto-bank-reconciliation.md rules 2, 8–10).
 *
 * One receipt per ledger row that moves money through the bank, read from the core's own payments ledger
 * (`buildLedger`): the plugin re-implements no amount. Cash and caisse-interne rows never reach the bank
 * and are left out; a « paiement unique » is one receipt for its total.
 */

const flag = (v) => Number(v || 0) === 1 || v === true;
const sdk = require('../../sdk');
const { toCentsOrZero: cents } = sdk.coreModule('money');
const { day } = require('./dates');
const installmentLabel = (...args) => sdk.coreModule('installmentPlan').installmentLabel(...args);
const {
  afterRefund, datedRefundsOf, expectedDates, addDays, trancheKey, splitIdOf, reservePercentOf, immediatePercentOf, LATE_AFTER_DAYS, saleLinkLedgerKey,
} = require('./molliePaymentSplits');
const { settlementLedgerRow } = require('./mollieCardSources');
const { isQontoAcquired } = require('./qontoAcquiring');

// Rule 46 — what a platform that took an acompte already paid out for it (PLATFORM PAYMENT's `acompteNet`).
const { acompteNet: platformAcompteNet, grossOf, taxPaidWithPayout } = sdk.coreModule('platformPayment');
const platformsModel = sdk.coreModule('platformsModel');

// The ledger rows of the direct buckets, with the stored column of their cash flag and their date.
const DIRECT_ROWS = {
  deposit: { cash: 'depositPaidCash', dueDate: 'depositDueDate', paidDate: 'depositPaidDate' },
  balance: { cash: 'balancePaidCash', dueDate: 'balanceDueDate', paidDate: 'balancePaidDate' },
  complement: { cash: 'complementPaidCash', dueDate: null, paidDate: 'complementPaidDate' },
  checkoutComplement: { cash: 'complementPaidCash', dueDate: null, paidDate: 'complementPaidDate' },
  endOfStayComplement: { cash: 'endOfStayComplementPaidCash', dueDate: null, paidDate: 'endOfStayComplementPaidDate' },
};

const reservationBrief = (row) => ({
  id: row.id,
  clientName: [row.firstName, row.lastName].filter(Boolean).join(' ').trim(),
  lastName: row.lastName || '',
  propertyName: row.propertyName || '',
  startDate: day(row.startDate),
  endDate: day(row.endDate),
  platform: row.platform || 'direct',
  reservationNumber: row.reservationNumber ? String(row.reservationNumber) : '',
  // specs/payments/quote-full-or-installments.md rule 14 — a stay born from a devis keeps the devis number in its transfer references.
  devisNumber: row.sourceDevisNumber ? String(row.sourceDevisNumber) : '',
  createdAt: day(row.createdAt),
});

/**
 * specs/payments/cheque-planned-bank-date.md rules 11-12 — the cheque of a payment, credited apart from its card and transfer lines: a
 * receipt of its own, expected on its planned date.
 */
function chequeReceipt({ reservationId, ledgerKey, amountCents, plannedBankDate, chequeNumber = null, receivedDate, brief, platform }) {
  return {
    reservationId, ledgerKey, label: chequeNumber ? `Chèque n° ${chequeNumber}` : 'Chèque', chequeNumber: chequeNumber || null, channel: 'direct', platform,
    expectedCents: Number(amountCents), grossCents: Number(amountCents), payoutRecorded: true,
    expectedDate: plannedBankDate, dueDate: plannedBankDate, paid: true, paidDate: receivedDate, linkPaidAt: null, cheque: true, reservation: brief,
  };
}

/** The dated cheque line of a settlement (one at most: a settlement holds one line per method), or undefined. */
const datedChequeLine = (settlement) => (settlement.tenders || []).find((t) => t.method === 'cheque' && t.plannedBankDate);

const stayChequeReceipts = (settlements, brief, platform) => settlements.flatMap((s) => {
  const cheque = datedChequeLine(s);
  return cheque ? [chequeReceipt({
    reservationId: brief.id, ledgerKey: `settlement-${s.id}-cheque`, amountCents: cheque.amountCents, plannedBankDate: cheque.plannedBankDate, chequeNumber: cheque.chequeNumber,
    receivedDate: day(s.paidDate), brief, platform,
  })] : [];
});

/**
 * specs/accounting/qonto-online-payouts.md rule 4 — a link Qonto acquired is credited whole the next day: what its single receipt carries on top
 * of the shape of a link without a split.
 */
const qontoLinkFields = (link) => (isQontoAcquired(link) ? { acquirer: 'qonto', expectedDate: addDays(day(link.paidAt), 1) } : {});

const TRANCHE_WORDS = { immediat: 'versement immédiat', retenue: 'retenue Mollie' };

/**
 * specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 7-8 — a paid link is two expected receipts, its immediate
 * share and its reserve, keyed `<ledgerKey>#immediat` and `<ledgerKey>#retenue`. A refund (rule 6) cuts the immediate
 * share first; a tranche left at 0 expects nothing. The guest still owes one échéance: the receipts are the bank's side.
 */
function trancheReceipts({ split, ledgerKey, label, brief, platform, ledgerRow = ledgerKey, reservationId = brief.id }) {
  const left = afterRefund(split);
  const dates = expectedDates({ paidAt: split.paidAt, holdDays: split.holdDays });
  const paidDay = day(split.paidAt);
  return [['immediat', left.immediateCents], ['retenue', left.reserveCents]].filter(([, cents]) => cents > 0).map(([tranche, cents]) => ({
    reservationId, ledgerKey: trancheKey(ledgerKey, tranche), baseKey: ledgerKey,
    label: `${label} · ${TRANCHE_WORDS[tranche]}`, channel: 'mollie', platform,
    expectedCents: cents, grossCents: cents, payoutRecorded: true,
    expectedDate: dates[tranche], dueDate: dates[tranche], paid: true, paidDate: paidDay, linkPaidAt: paidDay,
    mollie: {
      tranche, sourceType: split.sourceType, sourceKey: String(split.sourceKey), splitId: splitIdOf(split.sourceType, split.sourceKey),
      ledgerRow, paymentGrossCents: split.grossCents, ratePercent: split.ratePercent,
      holdDays: split.holdDays, lateAfterDays: LATE_AFTER_DAYS[tranche], molliePaymentId: split.molliePaymentId || null,
      // Rule 18 — the share the reserve really is of the payment (Mollie's own hold corrects the rate): the words print it.
      reservePercent: reservePercentOf(split), immediatePercent: immediatePercentOf(split), refundedCents: Number(split.refundedCents) || 0, datedRefunds: datedRefundsOf(split),
    },
    reservation: brief,
  }));
}

/**
 * specs/plugins/plugins-phase-1-sdk.md rule 47 (guest-app rule 35) — a paid link billing a plugin's own basket (a guest
 * order) lands on the account like any link payment: its whole amount, whatever part is flagged « à rembourser »
 * (that money leaves later, as a refund). On a platform stay as on a direct one: the guest paid GuestFlow, not
 * the platform.
 */
function basketReceipts(row, links, brief, platform, splitFor) {
  return links.filter((l) => l.status === 'paid' && l.basketJson && Number(l.amountCents) > 0).flatMap((l) => {
    const split = splitFor(l);
    const label = `Paiement en ligne (lien ${l.id})`;
    // A basket has no row of the payments ledger (its order is the plugin's): its tranches count in the fiche's schedule line only.
    if (split) return trancheReceipts({ split, ledgerKey: `basket-${l.id}`, label, brief, platform, ledgerRow: null });
    return [{
      reservationId: row.id, ledgerKey: `basket-${l.id}`, label,
      channel: 'link', platform,
      expectedCents: Number(l.amountCents), grossCents: Number(l.amountCents), payoutRecorded: true,
      expectedDate: day(l.paidAt), dueDate: day(l.paidAt), paid: true, paidDate: day(l.paidAt),
      linkPaidAt: day(l.paidAt),
      ...qontoLinkFields(l),
      reservation: brief,
    }];
  });
}

/**
 * @param {object} row                 the stored reservation row joined with its client and property
 * @param {object} deps
 * @param {Function} deps.buildLedger  the core's ledger
 * @param {Function} deps.parseGroup   the core's single-payment parser
 * @param {object[]} deps.links        the reservation's payment links
 * @param {object[]} [deps.installments] the reservation's installments (specs/payments/direct-installments.md rule 38)
 * @param {object[]} [deps.settlements] the reservation's split payments (specs/payments/mixed-method-payments.md rule 28)
 * @param {Function} [deps.settlementFigures] the core's reading of one settlement
 * @param {Function} [deps.splitFor] `(link) → stored Mollie split | null` (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 8)
 * @param {Function} [deps.sourceSplit] `(sourceType, sourceKey) → stored Mollie split | null`, for a card payment recorded on site (rule 1)
 * @param {string} deps.today
 * @returns {object[]} receipts
 */
function receiptsOfReservation(row, { buildLedger, parseGroup, links, installments = [], settlements = [], settlementFigures = null, splitFor = () => null, sourceSplit = () => null, today }) {
  const ledger = buildLedger({ row, links, today });
  const brief = reservationBrief(row);
  const platform = String(row.platform || 'direct');
  const isPlatform = platform.trim().toLowerCase() !== 'direct';
  const out = [];
  const isPaid = (r) => String(r.state).startsWith('paid');
  const baskets = basketReceipts(row, links, brief, platform, splitFor);
  // specs/sas/arrival-sas-rework.md rule 37 — a « Régler ma note » link that carried the arrival complement is ONE receipt, the link's: the
  // complement row it flipped (same day) is not expected a second time. A link of sales only never hides the complement's own receipt.
  const carriesComplement = (l) => {
    try { const b = JSON.parse(l.basketJson); return b && b.source === 'guestNote' && Array.isArray(b.carries) && b.carries.includes('complement'); } catch { return false; }
  };
  const noteLinkDays = new Set(links.filter((l) => l.status === 'paid' && l.basketJson && carriesComplement(l)).map((l) => day(l.paidAt)));

  if (isPlatform) {
    const balance = ledger.rows.find((r) => r.key === 'balance');
    if (!balance) return baskets;
    const paid = isPaid(balance);
    // Rule 8 — a platform that reverses the tax pays it with the transfer: the expected money is the host amount plus it.
    const grossRaw = grossOf(row, taxPaidWithPayout({ mode: platformsModel.getTouristTaxCollection(platform), box: row.platformTouristTaxAmount }));
    const payout = row.platformPayoutAmount != null && row.platformPayoutAmount !== '' && Number(row.platformPayoutAmount) > 0
      ? Number(row.platformPayoutAmount) : null;
    if (!(grossRaw > 0) && payout == null) return baskets;
    // Rule 46 — the solde credit of a platform that took an acompte carries the solde only.
    const acompteNet = platformAcompteNet(row);
    // Rule 31 of the reconciliation spec — what the platform kept as a penalty never reaches the account.
    const penalties = Math.max(0, Number(row.platformPenaltyAmount || 0));
    const soldeGross = acompteNet > 0 ? Math.max(0, grossRaw - Number(row.depositAmount || 0)) : grossRaw;
    out.push({
      reservationId: row.id, ledgerKey: 'balance', label: balance.label, channel: `platform:${platform}`, platform,
      expectedCents: payout != null ? cents(Math.max(0, payout - acompteNet - penalties)) : cents(soldeGross),
      grossCents: cents(soldeGross),
      payoutRecorded: payout != null,
      expectedDate: paid ? day(row.balancePaidDate) : day(row.balanceDueDate),
      dueDate: day(row.balanceDueDate),
      paid, paidDate: paid ? day(row.balancePaidDate) : null,
      reservation: brief,
    });
    return [...out, ...stayChequeReceipts(settlements, brief, platform), ...baskets];
  }

  // specs/payments/mixed-method-payments.md rule 28 — a payment split over several methods is expected settlement by
  // settlement, for its card, cheque and transfer lines only; what it paid is not expected a second time.
  const splitKinds = new Set(settlements.flatMap((s) => (s.parts || []).map((p) => p.kind)));
  const splitInstallments = new Set(settlements.filter((s) => s.targetKind === 'installment').map((s) => String(s.targetKey)));
  const splitGroup = settlements.some((s) => s.targetKind === 'arrivalGroup');
  const group = parseGroup(row.arrivalPaymentGroup);
  if (group && !group.cash && !splitGroup) {
    out.push({
      reservationId: row.id, ledgerKey: 'group', label: 'Paiement unique', channel: 'direct', platform,
      expectedCents: cents(group.total), grossCents: cents(group.total), payoutRecorded: true,
      expectedDate: group.at, dueDate: group.at, paid: true, paidDate: group.at, reservation: brief,
    });
  }
  // An installment of a plan is a receipt of its own — the plan replaced the acompte and the solde rows.
  // What the plan no longer owes (the stay is covered) expects nothing; paid in espèces never reaches the bank.
  const owed = !(Number(row.installmentsTarget || 0) > 0 && Number(row.installmentsPaidAmount || 0) >= Number(row.installmentsTarget));
  installments.forEach((i) => {
    const paid = Number(i.paid) === 1;
    if (!paid && !owed) return;
    if (paid && ['cash', 'internal'].includes(String(i.paidMethod))) return;
    if (paid && splitInstallments.has(String(i.id))) return;
    const paidLink = links.find((l) => l.status === 'paid' && l.type === 'installment' && Number(l.installmentId) === Number(i.id));
    // Rule 1 (second half) — an instalment recorded paid by card without a link went through Mollie as well.
    const split = paidLink ? splitFor(paidLink) : (paid && i.paidMethod === 'card' ? sourceSplit('tender', `installment:${i.id}`) : null);
    if (split) {
      out.push(...trancheReceipts({ split, ledgerKey: `installment-${i.number}`, label: installmentLabel(i.number, installments.length, { stay: row }), brief, platform }));
      return;
    }
    out.push({
      reservationId: row.id, ledgerKey: `installment-${i.number}`, installmentId: i.id, installmentCount: installments.length,
      label: installmentLabel(i.number, installments.length, { stay: row }),
      channel: paidLink ? 'link' : 'direct', platform,
      expectedCents: Number(i.amountCents), grossCents: Number(i.amountCents), payoutRecorded: true,
      expectedDate: paid ? day(i.paidDate) : day(i.dueDate),
      dueDate: day(i.dueDate), paid, paidDate: paid ? day(i.paidDate) : null,
      linkPaidAt: paidLink ? day(paidLink.paidAt) : null,
      ...(paidLink ? qontoLinkFields(paidLink) : {}),
      reservation: brief,
    });
  });
  ledger.rows.forEach((r) => {
    const meta = DIRECT_ROWS[r.key];
    if (!meta) return;
    if (r.state === 'na' || r.state === 'none' || r.state === 'paid-group') return;
    if (flag(row[meta.cash])) return;
    if (splitKinds.has(r.key === 'checkoutComplement' ? 'complement' : r.key) && isPaid(r)) return;
    const paid = isPaid(r);
    if (!(Number(r.amount) > 0)) return;
    if (r.key === 'complement' && paid && noteLinkDays.has(day(row.complementPaidDate))) return;
    const link = r.detail && r.detail.link && r.detail.link.status === 'paid' ? r.detail.link : null;
    // The complement's link is typed `complement` whichever row the ledger draws it on (arrival, or deferred to the check-out).
    const linkType = r.key === 'checkoutComplement' ? 'complement' : r.key;
    const paidLink = link ? links.find((l) => l.status === 'paid' && ['deposit', 'balance', 'full', 'complement'].includes(String(l.type))
      && ((linkType === 'balance' && ['balance', 'full'].includes(String(l.type))) || String(l.type) === linkType)) : null;
    const due = meta.dueDate ? day(row[meta.dueDate]) : null;
    const split = paidLink ? splitFor(paidLink) : null;
    if (split) {
      out.push(...trancheReceipts({ split, ledgerKey: r.key, label: r.label, brief, platform }));
      return;
    }
    out.push({
      reservationId: row.id, ledgerKey: r.key, label: r.label,
      channel: paidLink ? 'link' : 'direct', platform,
      expectedCents: cents(r.amount), grossCents: cents(r.amount), payoutRecorded: true,
      expectedDate: paid ? day(row[meta.paidDate]) : due,
      dueDate: due, paid, paidDate: paid ? day(row[meta.paidDate]) : null,
      linkPaidAt: paidLink ? day(paidLink.paidAt) : null,
      ...(paidLink ? qontoLinkFields(paidLink) : {}),
      reservation: brief,
    });
  });
  settlements.forEach((s) => {
    const figures = settlementFigures ? settlementFigures(s) : { bankCents: 0, byMethod: {} };
    let bankCents = figures.bankCents;
    // Rule 1 (second half) — the CB line of a split payment is Mollie's; its cheque and transfer lines stay one receipt.
    const cardSplit = (figures.byMethod.card || 0) > 0 ? sourceSplit('tender', `settlement:${s.id}`) : null;
    if (cardSplit) {
      out.push(...trancheReceipts({
        split: cardSplit, ledgerKey: `settlement-${s.id}-card`, label: 'Paiement réparti · CB', brief, platform,
        ledgerRow: settlementLedgerRow(s, installments),
      }));
      bankCents -= figures.byMethod.card;
    }
    const cheque = datedChequeLine(s);
    if (cheque) {
      out.push(...stayChequeReceipts([s], brief, platform));
      bankCents -= Number(cheque.amountCents);
    }
    if (!(bankCents > 0)) return;
    out.push({
      reservationId: row.id, ledgerKey: `settlement-${s.id}`, label: 'Paiement réparti (CB, chèque, virement)',
      channel: 'direct', platform,
      expectedCents: bankCents, grossCents: bankCents, payoutRecorded: true,
      expectedDate: day(s.paidDate), dueDate: day(s.paidDate), paid: true, paidDate: day(s.paidDate),
      linkPaidAt: null,
      reservation: brief,
    });
  });
  return [...out, ...baskets];
}

// The stay's split payments, read through the core's model (specs/payments/mixed-method-payments.md rule 28).
function settlementsReader(db) {
  const model = sdk.coreModule('paymentSettlementsModel').buildModel(db);
  const { settlementFigures } = sdk.coreModule('paymentTenders');
  return { settlementsOf: (reservationId) => model.listFor(reservationId), settlementFigures };
}

const RESERVATION_SQL = `
  SELECT r.*, c.firstName AS firstName, c.lastName AS lastName, p.name AS propertyName,
    (SELECT d.devisNumber FROM read_reservations d WHERE d.kind = 'devis' AND d.convertedReservationId = r.id ORDER BY d.id LIMIT 1) AS sourceDevisNumber
  FROM read_reservations r
  LEFT JOIN read_clients c ON c.id = r.clientId
  LEFT JOIN read_properties p ON p.id = r.propertyId
  WHERE COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL AND r.endDate >= ?`;

// Every fiche, whatever its dates (specs/accounting/reconciliation-link-any-fiche.md rule 1): the search and the rows a link rests on.
const RESERVATION_ANY_SQL = `
  SELECT r.*, c.firstName AS firstName, c.lastName AS lastName, p.name AS propertyName,
    (SELECT d.devisNumber FROM read_reservations d WHERE d.kind = 'devis' AND d.convertedReservationId = r.id ORDER BY d.id LIMIT 1) AS sourceDevisNumber
  FROM read_reservations r
  LEFT JOIN read_clients c ON c.id = r.clientId
  LEFT JOIN read_properties p ON p.id = r.propertyId
  WHERE COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL`;

// The ledger rows that bring money in without being a receipt of the period (rule 2): the date column of each.
const EXTRA_ROWS = {
  deposit: { cash: 'depositPaidCash', paidDate: 'depositPaidDate', dueDate: 'depositDueDate' },
  complement: { cash: 'complementPaidCash', paidDate: 'complementPaidDate', dueDate: null },
  checkoutComplement: { cash: 'complementPaidCash', paidDate: 'complementPaidDate', dueDate: null },
  endOfStayComplement: { cash: 'endOfStayComplementPaidCash', paidDate: 'endOfStayComplementPaidDate', dueDate: null },
  midStayNotes: { cash: null, paidDate: null, dueDate: null },
  cautionReceived: { cash: null, paidDate: 'cautionReceivedDate', dueDate: null },
};
const TRANCHE_SUFFIX = / · (versement immédiat|retenue Mollie)$/;
/** The row a ledger key belongs to: `endOfStayComplement#immediat` → `endOfStayComplement`. */
const baseKeyOf = (ledgerKey) => String(ledgerKey).split('#')[0];

/**
 * Rule 2 — the incoming money rows of ONE fiche, outside any period: deposit, balance or platform payout, installments,
 * split payments, complements, mid-stay notes, guest-app orders, caution received. Outgoing rows (caution returned,
 * refunds) and rows with no amount never. A row paid in cash never reaches the bank and is left out like in the period.
 * Each row is `{ reservationId, ledgerKey, label, amountCents, paid, paidDate, dueDate, tranched, receipt }`: `receipt` is
 * the expected receipt a link to this row rests on (`null` for a row already split in two tranches by a paid link).
 */
function incomingRows(row, deps) {
  const receipts = receiptsOfReservation(row, deps);
  const byBase = new Map();
  receipts.forEach((rc) => {
    const base = rc.baseKey || rc.ledgerKey;
    byBase.set(base, [...(byBase.get(base) || []), rc]);
  });
  const rows = [...byBase.entries()].map(([ledgerKey, list]) => {
    const [first] = list;
    if (first.mollie) {
      return {
        reservationId: row.id, ledgerKey, label: first.label.replace(TRANCHE_SUFFIX, ''), amountCents: first.mollie.paymentGrossCents,
        paid: true, paidDate: first.paidDate, dueDate: null, tranched: true, receipt: null,
      };
    }
    return {
      reservationId: row.id, ledgerKey, label: first.label, amountCents: first.payoutRecorded ? first.expectedCents : first.grossCents,
      paid: first.paid, paidDate: first.paidDate, dueDate: first.dueDate, tranched: false, receipt: first,
    };
  });
  // The caution is read from the row once received: the fiche froze its amount then.
  const ledger = deps.buildLedger({ row, links: deps.links, today: deps.today, cautionAmount: flag(row.cautionReceived) ? Number(row.cautionAmount || 0) : 0 });
  const brief = reservationBrief(row);
  const platform = String(row.platform || 'direct');
  const splitKinds = new Set((deps.settlements || []).flatMap((s) => (s.parts || []).map((p) => p.kind)));
  ledger.rows.forEach((r) => {
    const meta = EXTRA_ROWS[r.key];
    if (!meta || byBase.has(r.key)) return;
    if (['na', 'none', 'paid-group'].includes(r.state) || !(Number(r.amount) > 0)) return;
    const paid = String(r.state).startsWith('paid');
    if (meta.cash && flag(row[meta.cash])) return;
    if (paid && splitKinds.has(r.key === 'checkoutComplement' ? 'complement' : r.key)) return;
    const paidDate = paid && meta.paidDate ? day(row[meta.paidDate]) : null;
    const dueDate = meta.dueDate ? day(row[meta.dueDate]) : null;
    rows.push({
      reservationId: row.id, ledgerKey: r.key, label: r.label, amountCents: cents(r.amount), paid, paidDate, dueDate, tranched: false,
      receipt: {
        reservationId: row.id, ledgerKey: r.key, label: r.label, channel: 'direct', platform,
        expectedCents: cents(r.amount), grossCents: cents(r.amount), payoutRecorded: true,
        expectedDate: paid ? paidDate : dueDate, dueDate, paid, paidDate, linkPaidAt: null, reservation: brief,
      },
    });
  });
  return rows;
}

/**
 * Rule 9 — the receipts a fiche row earns by carrying a bank line or a Mollie payment attached by hand, even out of the
 * period: `add` are the receipts to append, `drop` the receipt keys they replace (a row split in two tranches by a manual
 * payment is no longer one receipt). A row nobody linked stays out: no gap is ever raised for the rest of the fiche.
 * @param {object[]} deps.existing    the receipts of the period
 * @param {object[]} deps.manualSplits the splits attached by hand
 * @param {object[]} deps.lines        every reconciliation line
 */
function linkedRowReceipts({ db, today, buildLedger, parseGroup, listLinks, listInstallments, splitFor, sourceSplit, existing, manualSplits, lines }) {
  const known = new Set(existing.map((r) => `${r.reservationId}|${r.ledgerKey}`));
  const wanted = new Map();
  // A fiche is read only when it holds something to add: a line outside the receipts, or a payment attached by hand.
  const touch = (id) => { if (!wanted.has(id)) wanted.set(id, { splits: new Map(), bare: new Set() }); return wanted.get(id); };
  manualSplits.forEach((s) => { if (Number(s.reservationId) > 0) touch(Number(s.reservationId)).splits.set(s.ledgerKey, s); });
  lines.forEach((l) => {
    const id = Number(l.reservationId);
    if (id <= 0 || String(l.ledgerKey).includes('#')) return;
    if (!known.has(`${id}|${l.ledgerKey}`) || (wanted.has(id) && wanted.get(id).splits.has(l.ledgerKey))) touch(id).bare.add(l.ledgerKey);
  });
  const add = [];
  const drop = new Set();
  const installmentsOf = installmentsReader(db, listInstallments);
  const { settlementsOf, settlementFigures } = settlementsReader(db);
  wanted.forEach((need, reservationId) => {
    const row = db.prepare(`${RESERVATION_ANY_SQL} AND r.id = ?`).get(reservationId);
    if (!row) return;
    const deps = {
      buildLedger, parseGroup, links: listLinks(row.id), installments: installmentsOf(row.id), settlements: settlementsOf(row.id), settlementFigures, splitFor, sourceSplit, today,
    };
    const brief = reservationBrief(row);
    const platform = String(row.platform || 'direct');
    incomingRows(row, deps).forEach((fr) => {
      const split = need.splits.get(fr.ledgerKey);
      if (split && !fr.tranched) {
        drop.add(`${reservationId}|${fr.ledgerKey}`);
        add.push(...trancheReceipts({ split, ledgerKey: fr.ledgerKey, label: fr.label, brief, platform, ledgerRow: fr.ledgerKey }));
        // A payment smaller than the row leaves it due: what the payment does not cover stays expected (link-any-fiche rule 8).
        const remainder = fr.receipt && !fr.receipt.paid && !need.bare.has(fr.ledgerKey) ? fr.receipt.expectedCents - split.grossCents : 0;
        if (remainder > 0) add.push({ ...fr.receipt, viaRow: true, expectedCents: remainder });
      }
      if (need.bare.has(fr.ledgerKey) && fr.receipt && (split || !known.has(`${reservationId}|${fr.ledgerKey}`))) {
        // A row the fiche already shows perçue expects what was linked to it, no more: a link short of its amount is no gap and its
        // remainder no receipt a credit could be proposed to. A row still due keeps what it expects, less the Mollie payment.
        const linked = lines.filter((l) => Number(l.reservationId) === reservationId && l.ledgerKey === fr.ledgerKey).reduce((sum, l) => sum + l.amountCents, 0);
        add.push(fr.receipt.paid
          ? { ...fr.receipt, viaRow: true, payoutRecorded: true, expectedCents: linked }
          : { ...fr.receipt, viaRow: true, expectedCents: Math.max(0, fr.receipt.expectedCents - (split ? split.grossCents : 0)) });
      }
    });
  });
  return { add, drop };
}

// The plan's rows, read through the core's installments model (a core table): a read failure is a real
// error and surfaces, never an empty plan that would silently expect nothing (audit 2026-10-27).
function installmentsReader(db, listInstallments) {
  if (typeof listInstallments === 'function') return listInstallments;
  const model = require('../../sdk').coreModule('installmentsModel').buildModel(db);
  return (reservationId) => model.listFor(reservationId);
}

/** Rule 2 — every in-scope reservation with its receipts. */
function expectedReceipts({ db, startDate, today, buildLedger, parseGroup, listLinks, listInstallments, splitFor, sourceSplit, sales = [], saleLinks = [], lines = [] }) {
  const rows = db.prepare(`${RESERVATION_SQL} ORDER BY r.endDate, r.id`).all(startDate);
  const installmentsOf = installmentsReader(db, listInstallments);
  const { settlementsOf, settlementFigures } = settlementsReader(db);
  const receipts = [];
  rows.forEach((row) => {
    receiptsOfReservation(row, { buildLedger, parseGroup, links: listLinks(row.id), installments: installmentsOf(row.id), settlements: settlementsOf(row.id), settlementFigures, splitFor, sourceSplit, today })
      .forEach((rc) => receipts.push(rc));
  });
  const dated = sdk.coreModule('pendingChequesModel').list(db);
  const known = new Set(receipts.map((rc) => `${rc.reservationId}|${rc.ledgerKey}`));
  return [
    ...receipts,
    // A planned date is enough to put a cheque in scope: a stay out of the period, or cancelled since, keeps it (spec edge cases).
    ...dated.filter((c) => c.reservationId > 0 && !known.has(`${c.reservationId}|${c.ledgerKey}`)).flatMap((c) => outOfScopeCheque(db, c)),
    ...saleReceipts(sales, sourceSplit, { saleLinks, splitFor, lines }),
    ...dated.filter((c) => c.reservationId === 0).map(saleChequeReceipt),
  ];
}

function outOfScopeCheque(db, cheque) {
  const row = db.prepare(`SELECT r.*, c.firstName AS firstName, c.lastName AS lastName, p.name AS propertyName,
      (SELECT d.devisNumber FROM read_reservations d WHERE d.kind = 'devis' AND d.convertedReservationId = r.id ORDER BY d.id LIMIT 1) AS sourceDevisNumber
    FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId WHERE r.id = ?`).get(cheque.reservationId);
  return row ? [chequeReceipt({ ...cheque, brief: reservationBrief(row), platform: String(row.platform || 'direct') })] : [];
}

/** Rule 27 — the cheque of a sale outside a stay: reservation id 0, the sale of the day it was taken as its brief. */
function saleChequeReceipt(cheque) {
  const key = `standalone:${cheque.saleId}:${cheque.receivedDate}`;
  const brief = saleBrief({ key, label: SALE_LABEL, client: null, date: cheque.receivedDate });
  return chequeReceipt({ ...cheque, brief: { ...brief, clientName: cheque.label, hasClient: cheque.label !== SALE_LABEL }, platform: 'direct' });
}

/** The brief of a sale outside a stay: no stay, the sale named by its key, its client when it has one. */
function saleBrief(sale) {
  const client = [sale.client && sale.client.firstName, sale.client && sale.client.lastName].filter(Boolean).join(' ').trim();
  return {
    id: null, saleKey: String(sale.key), clientName: client || sale.label, lastName: (sale.client && sale.client.lastName) || '', hasClient: Boolean(client),
    propertyName: '', startDate: null, endDate: null, platform: 'direct', reservationNumber: '', createdAt: null, saleLabel: sale.label, saleDate: sale.date || null,
  };
}

const SALE_LABEL = 'Vente hors séjour';

/**
 * Rule 1 (second half) — a sale made outside any stay and paid by card through Mollie: the same two tranches as a link,
 * with no fiche. Its receipts carry reservation id 0 (no stay) and a brief that names the sale (`saleKey`) and its client.
 * Loop t10 D10-2 (rule 32) — a paid payment link of a sale outside a stay (`saleLinks`: links with `saleRef`, no stay) yields its own
 * tranches (`splitFor(link)`: the stored split, else the provisional one), keyed `sale:<sale key>:link-<id>`, the sale key being
 * `<saleRef>:<Paris day paid>` — named by the sale of that day when it is listed, else by the link alone.
 */
function saleReceipts(sales, sourceSplit = () => null, { saleLinks = [], splitFor = () => null, lines = [] } = {}) {
  const saleLineKeys = new Set(lines.filter((l) => Number(l.reservationId || 0) === 0).map((l) => String(l.ledgerKey)));
  const restsOnLine = (ledgerKey) => saleLineKeys.has(trancheKey(ledgerKey, 'immediat')) || saleLineKeys.has(trancheKey(ledgerKey, 'retenue'));
  const card = sales.flatMap(({ sale, sourceType, sourceKey }) => {
    const split = sourceSplit(sourceType, sourceKey);
    // A card amount that is gone from the sale leaves nothing to expect, unless Mollie's own payment is the proof of it, or a bank line
    // already rests on one of its tranches (the split was kept for it, rule 3 of reconciliation-row-opens-fiche): it stays shown and undoable.
    if (!split || (!split.molliePaymentId && !(Number(sale.cardCents) > 0) && !restsOnLine(`sale:${sale.key}`))) return [];
    return trancheReceipts({ split, ledgerKey: `sale:${sale.key}`, label: sale.label, brief: saleBrief(sale), platform: 'direct', reservationId: 0, ledgerRow: null });
  });
  const byKey = new Map(sales.filter(({ sale }) => !sale.role).map(({ sale }) => [String(sale.key), sale]));
  const links = saleLinks.filter((l) => l.status === 'paid' && l.saleRef && l.paidAt && Number(l.amountCents) > 0).flatMap((l) => {
    const split = splitFor(l);
    const saleKey = `${l.saleRef}:${day(l.paidAt)}`;
    const sale = byKey.get(saleKey) || { key: saleKey, label: SALE_LABEL, client: null, date: day(l.paidAt) };
    if (!split) {
      if (!isQontoAcquired(l)) return [];
      const paidDay = day(l.paidAt);
      return [{
        reservationId: 0, ledgerKey: saleLinkLedgerKey(saleKey, l.id), label: `${sale.label} (lien ${l.id}) · paiement en ligne`,
        channel: 'link', platform: 'direct', expectedCents: Number(l.amountCents), grossCents: Number(l.amountCents), payoutRecorded: true,
        dueDate: paidDay, paid: true, paidDate: paidDay, linkPaidAt: paidDay, ...qontoLinkFields(l), reservation: saleBrief(sale),
      }];
    }
    return trancheReceipts({
      split, ledgerKey: saleLinkLedgerKey(saleKey, l.id), label: `${sale.label} (lien ${l.id})`, brief: saleBrief(sale), platform: 'direct', reservationId: 0, ledgerRow: null,
    });
  });
  return [...card, ...links];
}

/** The receipts of one reservation, scope included (the fiche's block). */
function expectedReceiptsOfReservation({ db, reservationId, startDate, today, buildLedger, parseGroup, listLinks, listInstallments, splitFor, sourceSplit }) {
  const row = db.prepare(`${RESERVATION_SQL} AND r.id = ?`).get(startDate, Number(reservationId));
  if (!row) {
    const dated = sdk.coreModule('pendingChequesModel').list(db).filter((c) => c.reservationId === Number(reservationId));
    return dated.length ? dated.flatMap((c) => outOfScopeCheque(db, c)) : null;
  }
  const installmentsOf = installmentsReader(db, listInstallments);
  const { settlementsOf, settlementFigures } = settlementsReader(db);
  return receiptsOfReservation(row, { buildLedger, parseGroup, links: listLinks(row.id), installments: installmentsOf(row.id), settlements: settlementsOf(row.id), settlementFigures, splitFor, sourceSplit, today });
}

module.exports = {
  expectedReceipts, expectedReceiptsOfReservation, receiptsOfReservation, reservationBrief, platformAcompteNet, saleReceipts,
  RESERVATION_SQL, RESERVATION_ANY_SQL, installmentsReader, settlementsReader, incomingRows, linkedRowReceipts, trancheReceipts, baseKeyOf,
};
