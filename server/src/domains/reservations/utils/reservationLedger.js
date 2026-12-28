/**
 * The payments ledger of a reservation (specs/payments/reservation-payment-ledger.md §3.1, §3.4, §3.5).
 *
 * One row per money movement, in the order money moves, each with its amount, its state in words, at
 * most one action and whether (and why not) its amount can be edited. The fiche renders the rows as
 * they come: it computes none of it (CLAUDE.md §6.0).
 *
 * Pure — no DB access. The controller hands it the stored row (paid flags, dates, caution, single
 * payment group), the live quote when the fiche is being edited (the unpaid amounts follow it, rule 7),
 * the payment links, the refund register and today.
 *
 * « Reste à percevoir » is `reservationSettlement.remainingToPay` (rule 5): the ledger adds no
 * arithmetic of its own.
 */

const paymentsPort = require('../ports/payments');
const { remainingToPay, platformPenalty, round2 } = require('../../pricing/utils/reservationSettlement');
const { isRetainedDeposit, isIndemnityLine, refundDeletionRefusal, COMMISSION_KEY } = require('../../pricing/utils/refunds');
const { parseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const { installmentLabel } = require('../../pricing/utils/installmentPlan');
const { isComplementDeferred, endOfStaySettledApart } = require('./checkoutComplement');
const { END_OF_STAY_BEFORE_CHECKOUT_CAPTION } = require('./endOfStayCheckout');
const { saleChannel } = require('../../catalogue/utils/saleChannel');
const { platformDisplay } = require('../../catalogue/utils/platformDisplay');
const { localIsoDate, localHourMinute } = require('../../../shared/localDate');
const { METHODS: TENDER_METHODS, PREPAID, prepaidBadges, lineLabel, targetFigures, currentCentsOf } = require('../../pricing/utils/paymentTenders');
const { chequeSentence, isDatedCheque } = require('./chequeWording');
const { roundedToCents: cents, frenchEuros: formatEuros } = require('../../../shared/money');
const { netOfCommission, storedNet } = require('../../pricing/utils/pricing/platformPayment');

const isoDay = (v) => {
  const s = String(v == null ? '' : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

/** « 23/08 », or « 23/08/2027 » when the year differs from the stay's (rule 4). */
function shortDate(iso, stayYear) {
  const d = isoDay(iso);
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return stayYear && y !== stayYear ? `${day}/${m}/${y}` : `${day}/${m}`;
}

const flag = (v) => Number(v || 0) === 1 || v === true;

// Edge case « Devis » — the devis does not store an acompte override yet: an edit would be lost.
const DEVIS_LOCK = Object.freeze({
  editable: false, mode: 'locked', min: null, max: null,
  reason: 'Sur un devis, l\'acompte suit le pourcentage du logement : le prix se règle par « Prix hébergement ajusté ».',
});

// `retained` is never shown as a means (its row says « Requalifié en indemnité »); the label is the fallback.
const METHOD_LABELS = { transfer: 'virement', cash: 'espèces', internal: 'caisse interne', retained: 'acompte conservé' };

const LINK_TYPES_BY_ROW = { deposit: ['deposit'], balance: ['balance', 'full'], complement: ['complement'] };

/**
 * The link shown on a row (rule 28): the open one when there is one, else the latest.
 */
function basketRefundOwed(link) {
  if (!link || !link.basketJson) return false;
  try { return JSON.parse(link.basketJson).refundOwed === true; } catch { return false; }
}

// What a basket link owes back: the part its owner flagged (`refundCents`), else the whole payment.
function basketRefundCents(link) {
  try {
    const part = Number(JSON.parse(link.basketJson).refundCents);
    if (Number.isInteger(part) && part > 0) return part;
  } catch { /* the whole payment */ }
  return Number(link.amountCents || 0);
}

// The words of the register's rows (rule 75), short and impersonal.
const OBLIGATION_WORDS = Object.freeze({
  basket: 'Paiement en ligne à rembourser',
  duplicatePayment: 'Paiement en double à rembourser',
  withdrawnLink: 'Paiement sur un lien retiré à rembourser',
  orderConflict: 'Commande en conflit à rembourser',
  neverBooked: 'Paiement sans séjour à rembourser',
});

const NEUTRAL_REFUND = Object.freeze({ refundOne: 'Paiement en ligne à rembourser', refundMany: 'Paiements en ligne à rembourser' });
const basketSource = (link) => { try { return String(JSON.parse(link.basketJson).source || ''); } catch { return ''; } };

/**
 * The row's words for refunds owed on baskets (specs/plugins/plugins-phase-1-sdk.md rule 47): the owning plugin's own labels
 * (`ctx.paymentBasket({ labels })`) when every owed link is one declared source, the core's neutral words otherwise.
 */
function basketRefundLabel(owed) {
  const sources = [...new Set(owed.map(basketSource))];
  const { registry } = require('../../settings/ports/pluginHost');
  const declared = sources.length === 1 ? registry.all()
    .flatMap((r) => r.paymentBaskets || []).find((basket) => basket.source === sources[0]) : null;
  const labels = { ...NEUTRAL_REFUND, ...((declared && declared.labels) || {}) };
  return owed.length > 1 ? labels.refundMany : labels.refundOne;
}

// specs/plugins/plugins-phase-1-sdk.md rule 47 — a link billing its own basket (a plugin's order) is no bucket's link.
const ofRow = (types) => (l) => types.includes(String(l.type)) && !l.basketJson;

function pickLink(links, rowKey) {
  const types = LINK_TYPES_BY_ROW[rowKey];
  if (!types) return null;
  const mine = (links || []).filter(ofRow(types));
  if (mine.length === 0) return null;
  const byNewest = [...mine].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  return byNewest.find((l) => l.status === 'open') || byNewest[0];
}

// Review of #902 (L5) — a solde link and a full link can both be open (a full request, then a solde request): the
// row shows the one `pickLink` chose, and every other open link of the row, so each can be withdrawn by hand —
// and every payment of the row still to settle (rule 56).
function otherOpenLinks(links, rowKey, shown) {
  const types = LINK_TYPES_BY_ROW[rowKey] || [];
  return (links || [])
    .filter((l) => ofRow(types)(l) && (l.status === 'open' || unsettledPayment(l)) && (!shown || l.id !== shown.id))
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

// specs/payments/payment-link-lifecycle.md rule 24 — the moment a link stops, in the operator's day and hour (the
// process runs in Europe/Paris). A sentinel or missing date (Qonto's `0001-01-01…`) is no moment.
function linkEnd(link, stayYear) {
  const ms = Date.parse(String((link && link.expiresAt) || ''));
  if (!(ms > 0)) return null;
  const at = new Date(ms);
  return `${shortDate(localIsoDate(at), stayYear)} à ${localHourMinute(at)}`;
}

const WITHDRAWN_LABELS = {
  refunded: 'Lien retiré · paiement remboursé',
  'amount-changed': 'Lien retiré · montant modifié',
  settled: 'Lien retiré · perçu autrement',
  'dates-taken': 'Lien retiré · dates prises',
  superseded: 'Lien retiré · doublon écarté',
};

function lapsedLabel(link, stayYear, providerLabel) {
  const end = link.cancelReason === 'validity' ? linkEnd(link, stayYear) : null;
  const label = end ? `Lien expiré le ${end}` : link.cancelReason === 'stay-started' ? 'Lien expiré · séjour commencé' : 'Lien expiré';
  return link.remoteCancelPendingAt ? `${label} · désactivation en attente chez ${providerLabel || 'le prestataire de paiement'}` : label;
}

const BUCKET_LINK_TYPES = new Set(['deposit', 'balance', 'full']);
// specs/payments/payment-link-lifecycle.md rule 56 — paid after its withdrawal by hand, not settled yet.
// Audit R11 (M1): also a `dates-taken` bucket payment held beside an installment plan (rule 63).
const unsettledPayment = (link) => paymentsPort.isUnsettledPayment(link);
// Review of #902 (O2, O3) — the amount in both confirmations; « Enregistrer » says what it does (a devis becomes a
// reservation; the guest is confirmed unless the nights are closed or taken) and is not offered on a read-only stay.
const CONFIRMING_LINK_TYPES = new Set(['deposit', 'full']);
function stayConfirmMessage(link, { isDevis, nightsUnavailable }) {
  // Review of #916 (2) — a link withdrawn for taken dates says why, not that the nights are taken today.
  const unavailable = link.cancelReason === 'dates-taken'
    ? 'sans confirmation au client (lien retiré : dates prises).'
    : 'sans confirmation au client : dates fermées ou prises.';
  if (isDevis) return nightsUnavailable ? `Le devis devient une réservation, ${unavailable}` : 'Le devis devient une réservation ; confirmation envoyée au client.';
  if (nightsUnavailable) return `Le montant est compté comme perçu, ${unavailable}`;
  return CONFIRMING_LINK_TYPES.has(String(link.type)) ? 'Le montant est compté comme perçu ; confirmation envoyée au client.' : 'Le montant est compté comme perçu.';
}
function settleActions(link, { readOnly, isDevis, nightsUnavailable }) {
  const amount = formatEuros(Number(link.amountCents || 0) / 100);
  return {
    linkId: Number(link.id),
    ...(readOnly ? {} : {
      // Rule 33 — a link withdrawn for taken dates is booked without a confirmation, whatever the nights read today.
      stay: { label: 'Enregistrer sur le séjour', confirmTitle: `Enregistrer ${amount} sur le séjour ?`, confirmMessage: stayConfirmMessage(link, { isDevis, nightsUnavailable: nightsUnavailable || link.cancelReason === 'dates-taken' }), confirmLabel: 'Enregistrer' },
    }),
    refunded: { label: 'Marquer remboursé', confirmTitle: `${amount} remboursés ?`, confirmMessage: 'À confirmer une fois le remboursement fait chez le prestataire.', confirmLabel: 'Remboursé' },
  };
}

// Rule 42 — « Lien retiré le {jour} »: a link withdrawn by hand ends at its withdrawal.
function operatorLabel(link, stayYear) {
  const ms = Date.parse(String(link.expiresAt || ''));
  return ms > 0 ? `Lien retiré le ${shortDate(localIsoDate(new Date(ms)), stayYear)}` : 'Lien retiré';
}

function linkDetail(link, { stayYear, due, canRequest, canWithdraw = false, providerLabel = null, settleContext = null }) {
  if (!link) return null;
  const created = shortDate(link.createdAt, stayYear);
  const paidOn = shortDate(link.paidAt, stayYear);
  const amount = formatEuros(Number(link.amountCents || 0) / 100);
  let label;
  if (link.status === 'open') {
    const end = linkEnd(link, stayYear);
    label = `Lien envoyé le ${created} · ${amount}${end ? ` · valable jusqu'au ${end}` : ''}`;
  } else if (link.status === 'paid') {
    label = link.cancelReason === 'amount-changed'
      ? `Payé par lien le ${paidOn} (ancien montant)`
      : `Payé par lien le ${paidOn}`;
  } else if (link.status === 'expired') label = lapsedLabel(link, stayYear, providerLabel);
  else if (unsettledPayment(link)) label = `${amount} payés le ${shortDate(localIsoDate(new Date(Date.parse(link.paidAt))), stayYear)} après retrait : à traiter`;
  else if (link.cancelReason === 'operator') label = operatorLabel(link, stayYear);
  else label = WITHDRAWN_LABELS[link.cancelReason] || 'Lien retiré';
  // « Renvoyer la demande » only while the row is still due, and only once the previous link is gone
  // (rule 28): an open link is still the request, a paid one settled it. Dates taken by another stay
  // refuse any new link (specs/payments/payment-link-lifecycle.md rule 11): nothing to offer.
  const resendable = due && canRequest && link.status !== 'open' && link.status !== 'paid'
    && link.cancelReason !== 'dates-taken' && !unsettledPayment(link)
    && ['deposit', 'balance', 'full', 'complement'].includes(String(link.type));
  return {
    status: link.status,
    label,
    ...(resendable ? { resend: { type: String(link.type), label: 'Renvoyer la demande' } } : {}),
    // specs/payments/payment-link-lifecycle.md rule 42 — an open link of a stay that is not read-only.
    ...(canWithdraw && link.status === 'open' ? {
      withdraw: {
        linkId: Number(link.id),
        label: 'Retirer le lien',
        confirmTitle: 'Retirer ce lien ?',
        confirmMessage: 'Il ne pourra plus être payé.',
        confirmLabel: 'Retirer',
      },
    } : {}),
    // Rule 56 — a payment received after a withdrawal by hand: the operator refunds it or records it on the stay.
    ...(settleContext && unsettledPayment(link) ? { settle: settleActions(link, settleContext) } : {}),
  };
}

/** Rule 4 — the due state of a row with a deadline. */
function dueState(deadline, today, stayYear, { platformPayout = false } = {}) {
  const d = isoDay(deadline);
  if (!d) return { state: 'due', tone: 'due', stateLabel: 'À percevoir' };
  if (today && d < today) return { state: 'late', tone: 'late', stateLabel: `En retard depuis le ${shortDate(d, stayYear)}` };
  return {
    state: 'due',
    tone: 'due',
    stateLabel: platformPayout ? `Attendu le ${shortDate(d, stayYear)}` : `À percevoir jusqu'au ${shortDate(d, stayYear)}`,
  };
}

// Payment-schedule rule 55 readings of 2026-11-02 — what the `retained` avoir kept. With nothing kept, a commission
// only; with the commission withheld on the paid solde on top of the acompte (or installments) kept, both, so the row
// never shows more than the « Acompte » row says was kept without saying why (review of PR #929, F3). The acompte's
// own commission sits inside the acompte: Σ commission lines beyond it is the solde's.
function retainedLabel(refund, r, planRows) {
  const lines = refund.lines || [];
  const commission = round2(lines.filter((l) => l.lineKey === COMMISSION_KEY).reduce((sum, l) => sum + Number(l.amountTtc || 0), 0));
  if (lines.length > 0 && lines.every((l) => l.lineKey === COMMISSION_KEY)) return 'Commission retenue';
  const acompteCommission = Number(r.depositPaid) === 1 && !Number(r.depositPaidCash || 0) ? round2(r.acompteCommissionAmount) : 0;
  const withSolde = commission > acompteCommission;
  // Rule 60 — an acompte collected beside the plan is kept with it.
  const withAcompte = (Number(r.depositPaid) === 1 || Number(r.depositPaidCash) === 1) && Number(r.depositAmount) > 0;
  if ((planRows || Number(r.installmentsPaidAmount) > 0) && withAcompte) return withSolde ? 'Acompte, échéances et commission conservés' : 'Acompte et échéances conservés';
  if (planRows || Number(r.installmentsPaidAmount) > 0) return withSolde ? 'Échéances et commission conservées' : 'Échéances conservées';
  return withSolde ? 'Acompte et commission conservés' : 'Acompte conservé';
}

/**
 * @param {object} p
 * @param {object|null} p.row       the stored reservation row (null for a fiche not saved yet)
 * @param {object|null} p.quote     the live quote (calculate-price), or null to read the stored amounts
 * @param {object} [p.live]         the live form values the quote does not echo: platform,
 *                                  depositDisabled, platformPayoutAmount, depositAmountOverride, kind
 * @param {object[]} [p.links]      payment_links rows of the reservation
 * @param {object[]} [p.refunds]    reservation_refunds rows (with their lines)
 * @param {object} [p.overpayment]  `{ ttc, lines }` — the live trop-perçu (reservation-refunds rule 34)
 * @param {object[]} [p.midStayNotes] the settled mid-stay notes
 * @param {number} [p.cautionAmount] the effective caution (live from the property until received)
 * @param {object|null} [p.installmentPlan] the `installmentPlan` payload (specs/payments/direct-installments.md rule 5):
 *                                  its installments REPLACE the acompte and solde rows
 * @param {object[]} [p.penalties]  the platform penalties of the stay (`{ amount, reason, date }`), drawn under the payout row
 *                                  (specs/accounting/reconciliation-assisted-matching.md rule 27)
 * @param {boolean} [p.canRequest]  a payment provider is ready (« Renvoyer la demande »)
 * @param {string|null} [p.providerLabel] the declared payment provider's name, for a deactivation still owed
 *                                  (specs/payments/payment-link-lifecycle.md rule 24)
 * @param {boolean} [p.nightsUnavailable] the stay's nights are closed or taken today: « Enregistrer sur le séjour »
 *                                  of a payment to settle confirms nobody (specs/payments/payment-link-lifecycle.md rule 56)
 * @param {boolean} [p.stayReadOnly] the stay the links answer for is read-only (a devis converted into a cancelled
 *                                  stay): no withdrawal, a payment to settle is refunded only (rule 56, O4)
 * @param {Set<number>} [p.nettedRefundIds] on a cancelled stay, the refunds its avoir read (payment-schedule rule 55
 *                                  reading of 2026-11-02, audit R16-L1); omitted, every refund before the avoir counts
 * @param {boolean} [p.endOfStayCollectible] the stay is checked out (utils/endOfStayCheckout): before, the mark of the
 *                                  end-of-stay complement is drawn disabled with its reason (rule 68, D20); omitted = collectible
 * @param {string} p.today          `YYYY-MM-DD`
 * @returns {{ rows: object[], remaining: number, remainingLabel: string, settled: boolean, prepaid: object[] }}
 */
function buildLedger({
  row = null, quote = null, live = {}, links = [], refunds = [], overpayment = null, obligations = null,
  midStayNotes = [], cautionAmount = 0, canRequest = false, installmentPlan = null, today,
  storedAccommodationPreArrival = null, penalties = [], providerLabel = null, nightsUnavailable = false, stayReadOnly = false,
  nettedRefundIds = null, endOfStayCollectible = true, settlements = [],
} = {}) {
  const r = row || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(live, k) && live[k] !== undefined;
  const platform = has('platform') ? live.platform : (r.platform || 'direct');
  const kind = has('kind') ? live.kind : (r.kind || 'reservation');
  const isDevis = kind === 'devis';
  const cancelled = kind === 'cancelled';
  const stored = Boolean(row && row.id);
  const canAct = stored && !isDevis && !cancelled;
  // A cancelled stay and a duplicate set aside are read-only: their links are never withdrawn by hand.
  const canWithdraw = stored && !cancelled && kind !== 'superseded' && !stayReadOnly;
  // Rule 56 — a payment received after a withdrawal by hand is settled on any stored stay (refund only when read-only).
  const settleContext = stored ? { readOnly: !canWithdraw, isDevis, nightsUnavailable: Boolean(nightsUnavailable) } : null;
  const stayYear = isoDay(r.startDate || (quote && quote.startDate) || live.startDate)?.slice(0, 4) || null;
  // Rule 24 — the engine's own split (specs/plugins/plugins-phase-p-productisation.md rule 45): a named
  // channel carries a platform amount and commissions; only a platform SALE drops the acompte and is
  // settled by a payout.
  const channel = saleChannel(platform);
  const isPlatform = channel.namedChannel;
  const ota = channel.platformSale;
  const platformName = platformDisplay(platform);
  const depositDisabled = flag(has('depositDisabled') ? live.depositDisabled : r.depositDisabled);
  const group = parseGroup(r.arrivalPaymentGroup);
  const inGroup = (bucket) => Boolean(group && group.buckets.includes(bucket));

  const paid = {
    deposit: !depositDisabled && (flag(r.depositPaid) || flag(r.depositPaidCash)),
    balance: flag(r.balancePaid) || flag(r.balancePaidCash),
    complement: flag(r.complementPaid) || flag(r.complementPaidCash),
    endOfStay: flag(r.endOfStayComplementPaid) || flag(r.endOfStayComplementPaidCash),
  };
  // Rule 7 — unpaid rows follow the live quote, paid rows keep what the stored row collected.
  const amountOf = (bucket, quoteField, rowField) => {
    if (paid[bucket] || !quote || quote[quoteField] == null) return round2(r[rowField]);
    return round2(quote[quoteField]);
  };
  const depositAmount = depositDisabled ? 0 : amountOf('deposit', 'depositAmount', 'depositAmount');
  const balanceAmount = amountOf('balance', 'balanceAmount', 'balanceAmount');
  const complementAmount = amountOf('complement', 'complementAmount', 'complementAmount');
  const liveEndOfStay = amountOf('endOfStay', 'endOfStayComplementTotal', 'endOfStayComplementAmount');
  // Rule 40 — while the fiche is edited, mid-stay sales the stored end-of-stay complement still owes but
  // the live quote no longer carries (their option line is gone from the fiche) stay due: the row keeps
  // the stored amount and says what « Enregistrer » would remove.
  const storedEndOfStay = round2(r.endOfStayComplementAmount);
  const droppedOnSave = Boolean(quote && stored && !paid.endOfStay && storedEndOfStay > liveEndOfStay + 0.004);
  const endOfStayAmount = droppedOnSave ? storedEndOfStay : liveEndOfStay;
  const fromQuote = (field, rowField = field) => (quote && quote[field] != null ? quote[field] : r[rowField]);
  // The engine zeroes the commissions of a direct stay; a stored row is read as stored (rule 5 parity).
  const commissionOf = (field) => round2(quote ? (isPlatform ? quote[field] : 0) : r[field]);
  const acompteCommission = commissionOf('acompteCommissionAmount');
  const soldeCommission = commissionOf('platformCommissionAmount');
  const depositDueDate = fromQuote('depositDueDate');
  const balanceDueDate = fromQuote('balanceDueDate');
  const preArrival = quote && quote.preArrivalAmount != null ? round2(quote.preArrivalAmount) : round2(depositAmount + balanceAmount);
  // Rule 16 — the stored ledger names the same ceiling the server enforces (fixed at the 2026-10-27 spec
  // review: `max` read null without a quote).
  const accommodation = quote && quote.accommodationPreArrival != null
    ? round2(quote.accommodationPreArrival)
    : (!quote && storedAccommodationPreArrival != null ? round2(storedAccommodationPreArrival) : null);
  const touristTaxOnSolde = accommodation == null ? null : round2(preArrival - accommodation);
  const platformTakesDeposit = quote && quote.platformTakesDeposit != null ? Boolean(quote.platformTakesDeposit) : depositAmount > 0;
  const overrideRaw = has('depositAmountOverride') ? live.depositAmountOverride : r.depositAmountOverride;
  const override = overrideRaw === '' || overrideRaw == null || !Number.isFinite(Number(overrideRaw)) ? null : round2(overrideRaw);

  const rows = [];
  const warn = (label) => ({ tone: 'warning', label });
  const futureWarning = (date) => (isoDay(date) && today && isoDay(date) > today ? [warn('Date future enregistrée')] : []);

  // A 0 € solde: nothing to collect — or, on a stay imported without a price, a price to enter (the
  // ledger never invents a remainder, nor a delay, out of a missing price).
  const unpriced = row != null && !(Number(r.finalPrice) > 0);
  const nothingDue = () => (unpriced
    ? { state: 'none', tone: 'muted', stateLabel: 'Prix à renseigner' }
    : { state: 'none', tone: 'muted', stateLabel: 'Rien à percevoir' });
  const paidLabel = (verb, date, origin) => `${verb} le ${shortDate(date, stayYear)}${origin ? ` · ${origin}` : ''}`;
  const undo = (confirm, confirmLabel = 'Annuler la perception') => (canAct ? { kind: 'undo', label: 'Annuler', confirm, confirmLabel } : null);
  const groupNote = (bucket) => (inGroup(bucket) ? ` Le paiement unique du ${shortDate(group.at, stayYear)} est dissous.` : '');

  const originOf = (bucket, cashFlag) => {
    if (inGroup(bucket)) return 'paiement unique';
    if (flag(cashFlag)) return 'caisse interne';
    const link = pickLink(links, bucket === 'endOfStay' ? null : bucket);
    if (link && link.status === 'paid') return 'lien de paiement';
    if (ota && (bucket === 'deposit' || bucket === 'balance')) return platformName;
    return '';
  };

  const planRows = installmentPlan && installmentPlan.installments && installmentPlan.installments.length > 0
    ? installmentPlan.installments : null;

  // ── Échéancier (specs/payments/direct-installments.md rules 5, 8, 13, 14) ─────────
  // The plan replaces the acompte and the solde: one row per installment, then the warning when the plan
  // holds more than the stay.
  if (planRows) {
    const count = planRows.length;
    const TONES = { paid: 'done', late: 'late', requested: 'due', toRequest: 'due', upcoming: 'due' };
    for (const installment of planRows) {
      const detail = { warnings: [] };
      if (installment.clamped) detail.warnings.push(warn('Date ramenée à l\'arrivée'));
      if (installment.status === 'paid') detail.warnings.push(...futureWarning(installment.paidDate));
      rows.push({
        key: `installment-${installment.number}`,
        label: installment.label || installmentLabel(installment.number, count, { stay: r }),
        amount: installment.amount,
        state: installment.status === 'paid' ? 'paid' : installment.status === 'late' ? 'late' : 'due',
        tone: TONES[installment.status] || 'due',
        stateLabel: installment.status === 'upcoming'
          ? `À percevoir jusqu'au ${shortDate(installment.dueDate, stayYear)}`
          : installment.status === 'late'
            ? `En retard depuis le ${shortDate(installment.dueDate, stayYear)}`
            : installment.statusLabel,
        action: null,
        amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
        detail: tidyDetail(detail),
        ...(installment.status === 'paid' && isoDay(installment.paidDate) ? { paidDate: isoDay(installment.paidDate) } : {}),
      });
    }
    if (installmentPlan.gap > 0) {
      rows.push({
        key: 'installmentGap', label: 'Échéancier au-dessus du séjour', amount: installmentPlan.gap, state: 'due', tone: 'warning',
        stateLabel: 'À régler : remboursement, geste commercial ou à garder',
        action: null, amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null }, detail: null,
      });
    }
  }

  // ── Acompte (rules 4, 6, 15-17, 20) ───────────────────────────────────────
  // Direct-installments rule 60 — an acompte collected before the plan keeps its paid row beside the installments.
  if (!planRows || paid.deposit) {
    let notApplicable = null;
    if (ota && !platformTakesDeposit) notApplicable = `Sans objet · ${platformName} encaisse en une fois`;
    else if (depositDisabled) notApplicable = 'Sans objet · acompte désactivé';
    else if (!paid.deposit && depositAmount === 0 && override == null) notApplicable = 'Sans objet · paiement en une fois';
    if (notApplicable && !paid.deposit) {
      rows.push({
        key: 'deposit', label: 'Acompte', amount: null, state: 'na', tone: 'muted', stateLabel: notApplicable,
        action: null, amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null }, detail: null,
      });
    } else {
      const shown = pickLink(links, 'deposit');
      const link = linkDetail(shown, { stayYear, due: !paid.deposit, canRequest, canWithdraw, providerLabel, settleContext });
      const detail = { warnings: [] };
      if (link) detail.link = link;
      const others = otherOpenLinks(links, 'deposit', shown).map((l) => linkDetail(l, { stayYear, due: false, canRequest, canWithdraw, providerLabel, settleContext }));
      if (others.length > 0) detail.otherLinks = others;
      if (isPlatform && acompteCommission > 0) {
        detail.commission = `Commission ${formatEuros(acompteCommission)} · net ${formatEuros(netOfCommission({ amount: depositAmount, commission: acompteCommission }))}`;
      }
      let base;
      if (paid.deposit) {
        const origin = originOf('deposit', r.depositPaidCash);
        const verb = cancelled ? null : 'Perçu';
        base = {
          state: inGroup('deposit') ? 'paid-group' : 'paid',
          tone: 'done',
          stateLabel: cancelled ? 'Conservé · indemnité d\'annulation' : paidLabel(verb, r.depositPaidDate, origin),
          action: planRows ? null : undo(`Annuler la perception de l'acompte du ${shortDate(r.depositPaidDate, stayYear)} ? L'écriture comptable correspondante disparaît.${groupNote('deposit')}`),
          amountEdit: {
            editable: false, mode: 'paid', min: null, max: null,
            reason: `Acompte perçu le ${shortDate(r.depositPaidDate, stayYear)} : annuler la perception pour corriger le montant.`,
          },
        };
        detail.warnings.push(...futureWarning(r.depositPaidDate));
        // Rule 32 — stored before the guard: a 0 € acompte ticked as perceived.
        if (!(depositAmount > 0)) detail.warnings.push(warn(`Acompte de ${formatEuros(0)} marqué perçu`));
      } else {
        const due = depositAmount > 0
          ? dueState(depositDueDate, today, stayYear)
          : { state: 'none', tone: 'muted', stateLabel: 'Aucun acompte' };
        let amountEdit;
        if (cancelled) amountEdit = { editable: false, mode: 'none', min: null, max: null, reason: null };
        else if (isDevis) amountEdit = DEVIS_LOCK;
        else if (paid.balance) {
          amountEdit = { editable: false, mode: 'locked', min: null, max: null, reason: 'Solde déjà perçu : l\'acompte ne peut plus changer.' };
        } else {
          amountEdit = {
            editable: true, mode: 'amount', min: 0, max: accommodation, reason: null,
            help: accommodation == null ? null : `Entre 0 et ${formatEuros(accommodation)}.`,
            ...(override != null ? { reset: { label: 'Calcul automatique', patch: { depositAmountOverride: '' } } } : {}),
          };
        }
        base = {
          ...due,
          action: canAct && depositAmount > 0 ? { kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le' } : null,
          amountEdit,
        };
        if (override != null && quote && quote.autoDepositAmount != null) {
          detail.hint = `Montant fixé · calcul auto ${formatEuros(quote.autoDepositAmount)}`;
        }
        // Rule 17 — a later price drop brought the accommodation under the frozen acompte: the engine
        // clamped it, the row says so.
        if (override != null && accommodation != null && override > accommodation + 0.004) {
          detail.warnings.push(warn(`Acompte ramené à ${formatEuros(depositAmount)} : l'hébergement a baissé`));
        }
      }
      rows.push({ key: 'deposit', label: 'Acompte', amount: depositAmount, ...base, detail: tidyDetail(detail) });
      if (planRows) rows.unshift(rows.pop());
    }
  }

  // ── Solde / Versement de la plateforme (rules 4, 15, 17-19, 24-26) ───────
  if (!planRows) {
    // A devis offering its installments shows the plan beside this line: it is the single payment, not a second « Solde ».
    const singlePayment = isDevis && quote && quote.paymentOffer && Array.isArray(quote.paymentOffer.installments);
    const label = ota ? `Versement ${platformName}` : singlePayment ? 'Paiement en une fois' : 'Solde';
    const shown = pickLink(links, 'balance');
    const link = linkDetail(shown, { stayYear, due: !paid.balance, canRequest, canWithdraw, providerLabel, settleContext });
    const detail = { warnings: [] };
    if (link) detail.link = link;
    const others = otherOpenLinks(links, 'balance', shown).map((l) => linkDetail(l, { stayYear, due: false, canRequest, canWithdraw, providerLabel, settleContext }));
    if (others.length > 0) detail.otherLinks = others;
    const depositRow = rows[0];
    const depositApplies = depositRow.state !== 'na';
    let base;
    if (isPlatform) {
      const penaltyTotal = platformPenalty(r);
      if (soldeCommission > 0 || penaltyTotal > 0) {
        detail.commission = `Commission ${formatEuros(soldeCommission)} · net ${formatEuros(balanceAmount - soldeCommission - penaltyTotal)}`;
      }
      if (penalties.length > 0) {
        detail.penalties = penalties.map((p) => ({ id: p.id, label: `Pénalité plateforme −${formatEuros(p.amount)} · ${p.reason} · ${shortDate(p.date, stayYear)}` }));
      }
      const payoutRaw = has('platformPayoutAmount') ? live.platformPayoutAmount : r.platformPayoutAmount;
      const payout = payoutRaw === '' || payoutRaw == null || !Number.isFinite(Number(payoutRaw)) ? null : round2(payoutRaw);
      // Rule 26 — the reconciliation chip, on the row: the whole net the platform settles against the
      // transfer the operator typed (the same « Net perçu » the statement block used to print).
      const expectedNet = quote && quote.platformNetReceivedAmount != null
        ? round2(quote.platformNetReceivedAmount)
        : round2(preArrival - acompteCommission - soldeCommission);
      if (payout != null) {
        const gap = round2(expectedNet - payout);
        detail.reconciliation = Math.abs(gap) < 0.005
          ? { tone: 'done', label: '✓ cohérent avec le virement' }
          : { tone: 'warning', label: `écart : ${formatEuros(gap)}` };
      }
      // specs/platforms/platform-statement-after-payout.md rules 1, 3 — a platform sale's statement stays correctable once received,
      // with the transfer it is read against; a channel counted as a direct sale keeps its received solde frozen: that
      // money came from the guest (review H1).
      const receivedPayoutEdit = () => {
        if (cancelled) return { editable: false, mode: 'none', min: null, max: null, reason: null };
        if (!ota) {
          return {
            editable: false, mode: 'locked', min: null, max: null,
            reason: `Versement reçu le ${shortDate(r.balancePaidDate, stayYear)} : annuler la réception pour corriger les montants.`,
          };
        }
        // Rule 4 — read from the stored row only: the live quote of a fiche being edited must not move what already came in.
        const net = payout != null ? payout : storedNet(r);
        return {
          editable: true, mode: 'statement', min: null, max: null, reason: null, correctable: true,
          received: { date: r.balancePaidDate || null, net, label: `Virement reçu le ${shortDate(r.balancePaidDate, stayYear)} (€)` },
        };
      };
      if (paid.balance) {
        base = {
          state: 'paid', tone: 'done',
          stateLabel: paidLabel(ota ? 'Reçu' : 'Perçu', r.balancePaidDate, ota ? platformName : originOf('balance', r.balancePaidCash)),
          action: undo(`Annuler la réception du versement du ${shortDate(r.balancePaidDate, stayYear)} ? L'écriture comptable correspondante disparaît.${groupNote('balance')}`, 'Annuler le versement'),
          amountEdit: receivedPayoutEdit(),
        };
        detail.warnings.push(...futureWarning(r.balancePaidDate));
      } else {
        base = {
          ...(balanceAmount > 0 ? dueState(balanceDueDate, today, stayYear, { platformPayout: ota }) : nothingDue()),
          action: canAct && balanceAmount > 0
            ? { kind: 'mark', label: 'Encaisser', dateLabel: ota ? 'Reçu le' : 'Perçu le', payout: { expected: soldeCommission > 0 ? round2(balanceAmount - soldeCommission) : null } }
            : null,
          // specs/platforms/platform-statement-after-payout.md rule 11 — a platform sale's statement is also written on a locked fiche.
          amountEdit: cancelled
            ? { editable: false, mode: 'none', min: null, max: null, reason: null }
            : { editable: true, mode: 'statement', min: null, max: null, reason: null, ...(ota ? { correctable: true } : {}) },
        };
      }
    } else if (paid.balance) {
      base = {
        state: inGroup('balance') ? 'paid-group' : 'paid',
        tone: 'done',
        stateLabel: paidLabel('Perçu', r.balancePaidDate, originOf('balance', r.balancePaidCash)),
        action: undo(`Annuler la perception du solde du ${shortDate(r.balancePaidDate, stayYear)} ? L'écriture comptable correspondante disparaît.${groupNote('balance')}`),
        amountEdit: {
          editable: false, mode: 'paid', min: null, max: null,
          reason: `Solde perçu le ${shortDate(r.balancePaidDate, stayYear)} : montant figé.`,
        },
      };
      detail.warnings.push(...futureWarning(r.balancePaidDate));
    } else {
      const split = depositApplies && !paid.deposit;
      const due = balanceAmount > 0 ? dueState(balanceDueDate, today, stayYear) : nothingDue();
      let amountEdit;
      if (cancelled) amountEdit = { editable: false, mode: 'none', min: null, max: null, reason: null };
      else if (isDevis) amountEdit = DEVIS_LOCK;
      else if (split) {
        amountEdit = {
          editable: true, mode: 'split', min: touristTaxOnSolde, max: preArrival, reason: null,
          help: touristTaxOnSolde == null ? null : `Entre ${formatEuros(touristTaxOnSolde)} et ${formatEuros(preArrival)} ; l'acompte prend le reste.`,
        };
      } else {
        amountEdit = { editable: true, mode: 'price', min: null, max: null, reason: null, help: 'Un autre solde change le prix de l\'hébergement.' };
      }
      if (paid.deposit) detail.hint = 'Acompte perçu : modifier le solde change le prix';
      base = { ...due, action: canAct && balanceAmount > 0 ? { kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le' } : null, amountEdit };
    }
    // Rule 24 of the reconciliation spec — a penalty is declared where the payout is, even on a fiche whose amounts are frozen.
    const penaltyAction = isPlatform && canAct ? { label: 'Déclarer une pénalité' } : null;
    rows.push({ key: 'balance', label, amount: balanceAmount, ...base, ...(penaltyAction ? { penaltyAction } : {}), detail: tidyDetail(detail) });
  }

  const afterBuckets = rows.length;

  // ── Compléments + notes en séjour (rules 2, 22, Q5) ──────────────────────
  // Rule 69 (audit R28-C-M1, verification V1) — merged while the arrival complement is still to collect or once both
  // were settled together, as buildCheckoutComplement reads it; an end of stay settled apart keeps its own card.
  const deferred = isComplementDeferred({
    ...r,
    // Rule 24 reads the end of stay the card draws: a live line added after a merged mark at 0 € must not hide in it (R29 N1).
    endOfStayComplementAmount: endOfStayAmount,
    complementDeferredToCheckout: has('complementDeferredToCheckout') ? live.complementDeferredToCheckout : r.complementDeferredToCheckout,
  }, complementAmount);
  const endOfStayApart = endOfStaySettledApart(r);
  const arrivalAdjusted = r.complementAmountOverride != null && r.complementAmountOverride !== '';
  const endAdjusted = r.endOfStayComplementAmountOverride != null && r.endOfStayComplementAmountOverride !== '';
  // specs/sas/offer-whole-complement.md rule 8.bis — a complement the operator's « Offrir » brings to 0 € keeps its card until the save, so the
  // gesture (and its note) can still be read and undone.
  const arrivalOffered = Boolean(quote && quote.checkoutComplement && Array.isArray(quote.checkoutComplement.lines)
    && quote.checkoutComplement.lines.some((l) => l.origin === 'arrival' && l.offered));
  const complementRow = ({ key, label, amount, bucket, paidFlag, cashFlag, dateField, dueLabel, slot, holdsEndOfStay = false, requestable = false }) => {
    const isPaid = paid[bucket];
    const detail = { warnings: [], slot };
    const link = bucket === 'complement' ? pickLink(links, 'complement') : null;
    if (link) {
      detail.link = linkDetail(link, { stayYear, due: !isPaid, canRequest: requestable, canWithdraw, providerLabel, settleContext });
      // Rule 31 — a retired link paid at its old amount: the operator settles the gap.
      if (link.status === 'paid' && link.cancelReason === 'amount-changed' && cents(amount) !== Number(link.amountCents || 0)) {
        detail.warnings.push(warn(`Payé ${formatEuros(Number(link.amountCents) / 100)} par un lien retiré, ${formatEuros(amount)} attendus`));
      }
    }
    // Complement-request spec rule 1 — no request yet on an unpaid arrival complement: the operator may send one.
    if (requestable && !isPaid && amount > 0 && !link) detail.request = { type: 'complement', label: 'Envoyer la demande de complément' };
    let base;
    if (isPaid) {
      const name = key === 'complement' ? 'du complément d\'arrivée' : 'du complément de fin de séjour';
      const cash = flag(cashFlag);
      base = {
        state: inGroup(bucket === 'endOfStay' ? 'endOfStayComplement' : bucket) ? 'paid-group' : 'paid',
        tone: 'done',
        stateLabel: paidLabel('Perçu', r[dateField], originOf(bucket === 'endOfStay' ? 'endOfStayComplement' : bucket, cashFlag)),
        action: undo(cash
          ? `Annuler la perception ${name} du ${shortDate(r[dateField], stayYear)} (caisse interne) ?`
          : `Annuler la perception ${name} du ${shortDate(r[dateField], stayYear)} ? L'écriture comptable correspondante disparaît.`),
      };
      detail.warnings.push(...futureWarning(r[dateField]));
    } else {
      base = {
        state: 'due', tone: amount > 0 ? 'due' : 'muted', stateLabel: amount > 0 ? dueLabel : 'Rien à percevoir',
        action: canAct && amount > 0 ? {
          kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le', cash: true,
          // Rule 68 (D20) — the end-of-stay complement waits for the check-out: the mark is shown, closed, with its reason.
          ...(holdsEndOfStay && !endOfStayCollectible ? { disabled: true, reason: END_OF_STAY_BEFORE_CHECKOUT_CAPTION } : {}),
        } : null,
      };
    }
    return {
      key, label, amount, ...base, bucket: paidFlag,
      amountEdit: cancelled
        ? { editable: false, mode: 'none', min: null, max: null, reason: null }
        : { editable: true, mode: 'complement', min: null, max: null, reason: null },
      detail: tidyDetail(detail),
    };
  };
  // Rule 69 — an end of stay settled apart keeps its own card: the merged one never asks for it again.
  const mergedAmount = round2(complementAmount + (endOfStayApart ? 0 : endOfStayAmount));
  if (deferred) {
    rows.push(complementRow({
      key: 'checkoutComplement', label: 'Complément de fin de séjour', amount: mergedAmount, bucket: 'complement',
      paidFlag: 'complementPaid', cashFlag: r.complementPaidCash, dateField: 'complementPaidDate',
      dueLabel: 'À percevoir au départ', slot: 'checkoutComplement', holdsEndOfStay: endOfStayAmount > 0 && !paid.endOfStay,
    }));
  } else {
    if (complementAmount > 0 || arrivalAdjusted || arrivalOffered) {
      rows.push(complementRow({
        key: 'complement', label: 'Complément d\'arrivée', amount: complementAmount, bucket: 'complement',
        paidFlag: 'complementPaid', cashFlag: r.complementPaidCash, dateField: 'complementPaidDate',
        dueLabel: 'À percevoir à l\'arrivée', slot: 'complement',
        requestable: canRequest && canAct && !isPlatform,
      }));
    }
  }
  const notes = Array.isArray(midStayNotes) ? midStayNotes : [];
  if (notes.length > 0) {
    const total = round2(notes.reduce((s, n) => s + (Number(n.total) || 0), 0));
    rows.push({
      key: 'midStayNotes', label: 'Notes en séjour', amount: total, state: 'paid', tone: 'done',
      stateLabel: notes.length > 1 ? `${notes.length} notes perçues` : '1 note perçue',
      action: null, amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
      detail: { slot: 'midStayNotes' },
    });
  }
  // specs/plugins/plugins-phase-1-sdk.md rule 47 (guest-app rule 36) — a basket paid by card that its plugin could not honour:
  // the money is on the link, nothing reached the fiche, the operator refunds it from the provider's space.
  const owedBaskets = obligations ? [] : (links || []).filter((l) => l.status === 'paid' && basketRefundOwed(l));
  // Rule 75 — with the register of obligations at hand, each open row is a row of its own with its close action. The lowered
  // paid line is the trop-perçu row below (the same money, one face), so it has none here.
  for (const obligation of (obligations || []).filter((o) => o.status === 'open' && o.origin !== 'lineLowered')) {
    const link = (links || []).find((l) => Number(l.id) === Number(obligation.paymentLinkId));
    const words = OBLIGATION_WORDS[obligation.origin] || OBLIGATION_WORDS.basket;
    rows.push({
      key: `obligation-${obligation.id}`,
      label: obligation.origin === 'basket' && link ? basketRefundLabel([link]) : words,
      amount: round2(obligation.amountCents / 100), state: 'due', tone: 'warning', stateLabel: 'À rembourser',
      action: stored ? { kind: 'closeObligation', label: 'Marquer remboursé', obligationId: obligation.id, confirmTitle: 'Marquer comme remboursé ?', confirmLabel: 'Marquer remboursé' } : null,
      amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
      detail: { lines: [`${formatEuros(obligation.amountCents / 100)}${obligation.reason ? ` : ${obligation.reason}` : ''}${link ? `, lien ${link.id}` : ''}`] },
    });
  }
  if (owedBaskets.length > 0) {
    rows.push({
      key: 'basketRefunds', label: basketRefundLabel(owedBaskets),
      amount: owedBaskets.reduce((sum, l) => sum + basketRefundCents(l), 0) / 100, state: 'due', tone: 'warning', stateLabel: 'À rembourser',
      action: null, amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
      detail: {
        lines: owedBaskets.map((l) => {
          const paid = Number(l.amountCents || 0);
          const owed = basketRefundCents(l);
          const head = owed < paid ? `${formatEuros(owed / 100)} à rendre sur ${formatEuros(paid / 100)}` : formatEuros(paid / 100);
          return `${head} payés${l.paidAt ? ` le ${shortDate(localIsoDate(new Date(Date.parse(l.paidAt))), stayYear)}` : ''} par carte, lien ${l.id}`;
        }),
      },
    });
  }
  if ((!deferred || endOfStayApart) && (endOfStayAmount > 0 || endAdjusted)) {
    rows.push(complementRow({
      key: 'endOfStayComplement', label: 'Complément de fin de séjour', amount: endOfStayAmount, bucket: 'endOfStay',
      paidFlag: 'endOfStayComplementPaid', cashFlag: r.endOfStayComplementPaidCash, dateField: 'endOfStayComplementPaidDate',
      dueLabel: 'À percevoir au départ', slot: 'endOfStayComplement', holdsEndOfStay: true,
    }));
  }

  // ── Remboursements + trop-perçu ───────────────────────────────────────────
  if (overpayment && round2(overpayment.ttc) > 0) {
    rows.push({
      key: 'overpayment', label: 'Trop-perçu', amount: round2(overpayment.ttc), state: 'due', tone: 'warning',
      stateLabel: 'À rembourser',
      action: canAct ? { kind: 'refund', label: 'Rembourser' } : null,
      amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
      // What the refund dialog opens on, so a fiche that shows only the stored ledger still prefills it.
      // Loop t7 B7-3 (rule 112) — and the cash notes' part of it, when only a part: proposed first, « caisse interne ».
      refundPrefill: {
        overpaymentTtc: round2(overpayment.ttc), overpaymentLines: overpayment.lines || [], method: overpayment.method || null,
        ...(overpayment.cash ? { cashPart: overpayment.cash } : {}),
      },
      detail: {
        lines: (overpayment.lines || []).filter((l) => Number(l.collectedTtc) > 0)
          .map((l) => (l.excessOnly
            ? `${l.label} : ${formatEuros(l.collectedTtc)} encaissés en trop`
            : `${l.label} : ${formatEuros(l.collectedTtc)} encaissés, ${formatEuros(l.dueTtc)} dus`)),
      },
    });
  }
  for (const refund of refunds || []) {
    const when = shortDate(refund.refundDate, stayYear);
    // Payment-schedule rule 32bis, reading of 2026-11-02 — the cancellation kept this money as an indemnity.
    if (isRetainedDeposit(refund.method)) {
      rows.push({
        // A cancelled fiche shows no plan rows: the installments it collected still name the money kept.
        // Payment-schedule rule 55 reading of 2026-11-02 — with nothing kept, the avoir requalifies a commission only.
        key: `refund-${refund.id}`,
        label: retainedLabel(refund, r, planRows),
        amount: -round2(refund.totalTtc), state: 'retained', tone: 'info',
        stateLabel: `Requalifié en indemnité le ${when}`,
        action: null,
        amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
        detail: { lines: (refund.lines || []).map((l) => `${l.label} : ${formatEuros(l.amountTtc)}`) },
      });
      continue;
    }
    const method = METHOD_LABELS[refund.method] || '';
    // Refunds rule 48 — given back from the indemnity of a cancelled stay, not from the sale.
    const lines = refund.lines || [];
    const allFromIndemnity = lines.length > 0 && lines.every(isIndemnityLine);
    rows.push({
      key: `refund-${refund.id}`, label: 'Remboursement', amount: -round2(refund.totalTtc), state: 'refunded', tone: 'info',
      stateLabel: `${allFromIndemnity ? 'Rendu sur l\'indemnité' : 'Rendu'} le ${when}${method ? ` · ${method}` : ''}`,
      // Refunds rule 6 reading of 2026-11-02 — on a cancelled stay, the fiche deletes every refund the server deletes:
      // the ones the cancellation never read (review of PR #929, F2 and F5).
      action: (canAct || (stored && cancelled)) && !refundDeletionRefusal(refund, refunds, { ...r, kind }, nettedRefundIds)
        ? { kind: 'deleteRefund', label: 'Supprimer', refundId: refund.id, confirm: 'Supprimer ce remboursement ? L\'avoir correspondant sera supprimé.' } : null,
      amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
      detail: {
        lines: lines.map((l) => `${l.label}${!allFromIndemnity && isIndemnityLine(l) ? ' · sur l\'indemnité' : ''} : − ${formatEuros(l.amountTtc)}`),
        ...(refund.reason ? { note: `« ${refund.reason} »` } : {}),
      },
    });
  }

  // ── Paiements après retrait (specs/payments/payment-link-lifecycle.md rule 63) ──────
  // A payment to settle that no row above shows — an installment plan replaces the acompte and solde rows —
  // gets a row of its own, right after the buckets, so « Marquer remboursé » stays reachable. Beside a plan, an
  // acompte / solde / séjour payment is refunded only (Adrien, 2026-10-31): the plan holds the pre-arrival money.
  if (settleContext) {
    const shown = new Set(rows.flatMap((x) => [x.detail?.link, ...(x.detail?.otherLinks || [])])
      .filter((l) => l && l.settle).map((l) => l.settle.linkId));
    const waiting = (links || []).filter((l) => unsettledPayment(l) && !shown.has(Number(l.id)))
      .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    if (waiting.length > 0) {
      const heldByPlan = (l) => Boolean(planRows) && BUCKET_LINK_TYPES.has(String(l.type));
      const details = waiting.map((l) => linkDetail(l, {
        stayYear, due: false, canRequest: false, canWithdraw, providerLabel,
        settleContext: heldByPlan(l) ? { ...settleContext, readOnly: true } : settleContext,
      }));
      const [first, ...rest] = details;
      rows.splice(afterBuckets, 0, {
        key: 'withdrawnPayments',
        label: waiting.length > 1 ? 'Paiements après retrait' : 'Paiement après retrait',
        amount: waiting.reduce((sum, l) => sum + Number(l.amountCents || 0), 0) / 100,
        state: 'due', tone: 'warning', stateLabel: 'À traiter',
        action: null,
        amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
        detail: tidyDetail({
          link: first,
          ...(rest.length > 0 ? { otherLinks: rest } : {}),
          // Only while the plan can still be deleted: an échéance paid freezes it (direct-installments rule 35).
          ...(!settleContext.readOnly && waiting.some(heldByPlan) && !planRows.some((i) => i.status === 'paid')
            ? { note: 'Supprimer l’échéancier pour l’enregistrer sur le séjour.' } : {}),
        }),
      });
    }
  }

  // ── Caution (rules 6, 12) ─────────────────────────────────────────────────
  if (!isDevis) {
    const received = flag(r.cautionReceived);
    const returned = flag(r.cautionReturned);
    const caution = round2(cautionAmount);
    const none = { editable: false, mode: 'none', min: null, max: null, reason: null };
    // A cancelled stay never takes the caution it was not given (reservation-payment-ledger rule 74, audit R43-RES-L1).
    if ((caution <= 0 || cancelled) && !received && !returned) {
      rows.push({ key: 'caution', label: 'Caution', amount: null, state: 'na', tone: 'muted', stateLabel: 'Sans objet', action: null, amountEdit: none, detail: null });
    } else {
      const recvDetail = { warnings: futureWarning(r.cautionReceivedDate) };
      rows.push(received
        ? {
          key: 'cautionReceived', label: 'Caution reçue', amount: caution, state: 'paid', tone: 'done',
          stateLabel: `Reçue le ${shortDate(r.cautionReceivedDate, stayYear)}`,
          action: undo(`Annuler la réception de la caution du ${shortDate(r.cautionReceivedDate, stayYear)} ?${returned ? ' La restitution est annulée aussi.' : ''}`, 'Annuler la réception'),
          amountEdit: none, detail: tidyDetail(recvDetail),
        }
        : {
          key: 'cautionReceived', label: 'Caution reçue', amount: caution, state: 'due', tone: 'due',
          stateLabel: 'À recevoir à l\'arrivée',
          action: canAct ? { kind: 'mark', label: 'Recevoir', dateLabel: 'Reçue le' } : null,
          amountEdit: none, detail: null,
        });
      const retDetail = { warnings: futureWarning(r.cautionReturnedDate) };
      if (returned && !received) retDetail.warnings.push(warn('Restituée sans réception enregistrée'));
      if (returned) {
        rows.push({
          key: 'cautionReturned', label: 'Caution restituée', amount: caution, state: 'paid', tone: 'done',
          stateLabel: `Rendue le ${shortDate(r.cautionReturnedDate, stayYear)}`,
          action: undo(`Annuler la restitution de la caution du ${shortDate(r.cautionReturnedDate, stayYear)} ?`, 'Annuler la restitution'),
          amountEdit: none, detail: tidyDetail(retDetail),
        });
      } else if (!received) {
        rows.push({
          key: 'cautionReturned', label: 'Caution restituée', amount: caution, state: 'waiting', tone: 'muted',
          stateLabel: 'Après réception', action: null, amountEdit: none, detail: null,
        });
      } else {
        rows.push({
          key: 'cautionReturned', label: 'Caution restituée', amount: caution, state: 'due', tone: 'due',
          // A cancelled stay has no departure: its caution is owed back now (audit R38-C-L1).
          stateLabel: cancelled ? 'À rendre' : 'À rendre au départ',
          // Cancellation rule 59 — a caution held on a cancelled stay is still given back.
          action: canAct || (stored && cancelled) ? { kind: 'mark', label: 'Restituer', dateLabel: 'Rendue le', after: isoDay(r.cautionReceivedDate) } : null,
          amountEdit: none, detail: null,
        });
      }
    }
  }

  if (droppedOnSave) {
    const row = rows.find((x) => x.key === 'endOfStayComplement');
    if (row) {
      const lost = round2(storedEndOfStay - liveEndOfStay);
      row.detail = { ...(row.detail || {}), warnings: [...((row.detail && row.detail.warnings) || []),
        warn(`« Enregistrer » retirerait ${formatEuros(lost)} encore dus : une prestation vendue en séjour n'est plus sur la fiche`)] };
    }
  }

  // Rule 41 — a paid row carries its date, so undoing then redoing it can propose the same day.
  const PAID_DATES = {
    deposit: r.depositPaidDate, balance: r.balancePaidDate, complement: r.complementPaidDate,
    checkoutComplement: r.complementPaidDate, endOfStayComplement: r.endOfStayComplementPaidDate,
    cautionReceived: r.cautionReceivedDate, cautionReturned: r.cautionReturnedDate,
  };
  for (const row of rows) {
    if (String(row.state).startsWith('paid') && isoDay(PAID_DATES[row.key])) row.paidDate = isoDay(PAID_DATES[row.key]);
  }

  // Rule 33 — while the fiche is edited (live quote), a row whose amount the save would change says
  // what is stored now: a mark is recorded against the stored amount, after the save.
  if (quote && stored) {
    const storedOf = {
      deposit: depositDisabled ? 0 : round2(r.depositAmount),
      balance: round2(r.balanceAmount),
      complement: round2(r.complementAmount),
      endOfStayComplement: round2(r.endOfStayComplementAmount),
      checkoutComplement: round2(Number(r.complementAmount || 0) + (endOfStayApart ? 0 : Number(r.endOfStayComplementAmount || 0))),
    };
    for (const row of rows) {
      if (!(row.key in storedOf) || row.amount == null || String(row.state).startsWith('paid')) continue;
      row.storedAmount = storedOf[row.key];
      if (cents(row.amount) !== cents(row.storedAmount)) {
        row.changesOnSave = true;
        row.detail = { ...(row.detail || {}), pending: `Enregistré : ${formatEuros(row.storedAmount)} · « Enregistrer » applique le nouveau montant` };
      }
    }
  }

  decorateSplitRows(rows, { stay: row, settlements, canAct, stayYear, installmentPlan, ota });

  // ── Reste à percevoir (rule 5) ────────────────────────────────────────────
  const remaining = remainingToPay({
    ...r,
    kind,
    depositDisabled: depositDisabled ? 1 : 0,
    depositAmount,
    balanceAmount,
    complementAmount,
    endOfStayComplementAmount: endOfStayAmount,
    acompteCommissionAmount: acompteCommission,
    platformCommissionAmount: soldeCommission,
  });
  // specs/reservations/reservation-fiche-declutter.md rule 23 — rows that say nothing, flagged for the display alone: the ledger keeps them.
  for (const x of rows) {
    if ((x.key === 'deposit' && x.state === 'na') || (x.key === 'cautionReturned' && x.state === 'waiting')) x.hidden = true;
  }
  // Its rule 11 — the first row still to collect, never the caution. An installment is marked from its plan card: its row carries no action.
  // A row paid in part is still to collect: its reste (`split.remainders`) carries the button.
  const collectable = (x) => Boolean(x.split && x.split.remainders.length > 0) || (String(x.key).startsWith('installment-') ? x.state !== 'paid' && Number(x.amount) > 0
    : Boolean(x.action) && x.action.kind === 'mark' && !x.action.disabled && !String(x.key).startsWith('caution'));
  const nextDue = canAct ? rows.find(collectable) : null;
  return {
    rows,
    nextDueKey: nextDue ? nextDue.key : null,
    remaining,
    // Rule 73 (verification R42 L4) — a cancelled stay that owes nothing closes on its rows' own words: nothing was
    // necessarily collected, so « Tout est perçu » would read the write-off as a payment.
    remainingLabel: remaining === 0 ? (cancelled ? 'Rien à percevoir' : 'Tout est perçu') : `Reste à percevoir ${formatEuros(remaining)}`,
    closing: remaining === 0
      ? (cancelled
        ? { label: 'Rien à percevoir', amount: null, tone: 'muted' }
        : unpriced && !(quote && Number(quote.finalPrice) > 0)
          ? { label: 'Prix à renseigner', amount: null, tone: 'muted' }
          : { label: 'Tout est perçu', amount: null, tone: 'done' })
      : { label: 'Reste à percevoir', amount: remaining, tone: 'due' },
    settled: remaining === 0,
    // voucher-paid-badge rules 1-2 — what paid the stay in advance; none on a devis (a devis holds a voucher, it has not been paid by it).
    // voucher-paid-badge rules 1-2 — none on a quote; none on a cancelled stay, whose « Recréditer le bon » leaves the tender in place.
    prepaid: isDevis || cancelled ? [] : prepaidBadges((settlements || []).flatMap((s) => s.tenders)),
  };
}

// specs/payments/mixed-method-payments.md rules 21-22, 30-33 — the rows the operator marks by hand offer « Plusieurs
// moyens » (`action.split`), and a row paid that way shows its settlements, their correction and the reste.
const SPLIT_BUCKET_OF_ROW = {
  deposit: 'deposit', balance: 'balance', complement: 'complement', checkoutComplement: 'complement', endOfStayComplement: 'endOfStayComplement',
};
const SPLIT_METHODS = TENDER_METHODS.map((m) => ({ value: m.value, label: m.label }));

// Rule 2 — on a platform sale the acompte and the solde are the platform's money: never split at the desk.
const PLATFORM_MONEY_ROWS = new Set(['deposit', 'balance']);

function decorateSplitRows(rows, { stay = null, settlements, canAct, stayYear, installmentPlan, ota = false }) {
  for (const row of rows) {
    const markable = canAct && SPLIT_BUCKET_OF_ROW[row.key] && !(ota && PLATFORM_MONEY_ROWS.has(row.key))
      && row.action && row.action.kind === 'mark'
      && !row.action.payout && !row.action.disabled && Number(row.amount) > 0 && !String(row.state).startsWith('paid');
    // Rule 44 — the acompte is paid whole, on the books or in the caisse: the lines offer no reste and no geste.
    if (markable) row.action = { ...row.action, split: { dueCents: cents(row.amount), methods: SPLIT_METHODS, ...(row.key === 'deposit' ? { whole: true } : {}) }, cheque: { dueCents: cents(row.amount) } };
  }
  if (!Array.isArray(settlements) || settlements.length === 0) return;
  const byTarget = new Map();
  for (const s of settlements) {
    const key = `${s.targetKind}:${s.targetKey}`;
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(s);
  }
  const installmentNumber = (id) => {
    const found = installmentPlan && (installmentPlan.installments || []).find((i) => String(i.id) === String(id));
    return found ? found.number : null;
  };
  const used = new Set();
  for (const list of byTarget.values()) {
    const first = list[0];
    const kinds = (first.parts || []).map((p) => p.kind);
    const row = rows.find((x) => !used.has(x) && String(x.state).startsWith('paid') && (
      (first.targetKind === 'arrivalGroup' && x.state === 'paid-group')
      || (first.targetKind === 'bucket' && kinds.includes(SPLIT_BUCKET_OF_ROW[x.key]))
      || (first.targetKind === 'midStayNote' && x.key === 'midStayNotes')
      || (first.targetKind === 'installment' && x.key === `installment-${installmentNumber(first.targetKey)}`)));
    // cheque-planned-bank-date rule 31 — a payment by cheque over several rows is taken back whole: « Annuler » on any of them says and does so.
    // The single arrival payment has its own gesture; one cheque over several rows outside it un-ticks them together (`unpay`).
    const grouped = first.targetKind === 'arrivalGroup' && Boolean(stay && stay.arrivalPaymentGroup);
    if (list.some((s) => s.tenders.some(isDatedCheque)) && kinds.length > 1 && (grouped || first.targetKind === 'bucket')) {
      const paid = list.reduce((sum, s) => sum + s.tenders.reduce((part, t) => part + Number(t.amountCents), 0), 0);
      const confirm = `Annuler le paiement ${grouped ? 'unique ' : ''}du ${shortDate(first.paidDate, stayYear)}, ${formatEuros(paid / 100)} en tout ? Toutes les lignes qu'il réglait redeviennent dues.`;
      for (const other of rows.filter((x) => kinds.includes(SPLIT_BUCKET_OF_ROW[x.key]) && x.action && x.action.kind === 'undo')) {
        other.action = { ...other.action, confirm, confirmLabel: 'Annuler le paiement', ...(grouped ? { wholePayment: true } : { unpay: Object.fromEntries(kinds.map((k) => [`${k}Paid`, false])) }) };
      }
    }
    if (!row) continue;
    if (first.targetKind !== 'midStayNote') used.add(row);
    const f = targetFigures(list, { currentCents: currentCentsOf(first.parts, stay) });
    const dueCents = Math.round(f.shortfallDueCents);
    const views = list.map((s, i) => {
      // The reste still due has its own block (`split.remainders`), with its « Encaisser »: not repeated here.
      const shortfall = s.shortfallKind === 'waived'
        ? { kind: 'waived', label: `Geste commercial ${formatEuros(s.shortfallCents / 100)}` }
        : null;
      return {
        id: s.id,
        paidDate: s.paidDate,
        // The row's state already says « Perçu le … · plusieurs moyens »: the first block is named for what it lists.
        label: i === 0 ? 'Moyens de paiement' : `Reste perçu le ${shortDate(s.paidDate, stayYear)}`,
        // One cheque, one row, nothing left over: the row's state already reads « Chèque n° … reçu le … » (reading of 2026-12-25).
        lines: first.targetKind !== 'midStayNote' && list.length === 1 && s.tenders.length === 1 && isDatedCheque(s.tenders[0]) && !Number(s.tenders[0].internal) && !s.shortfallKind && dueCents === 0 && f.overpaidCents === 0
          ? []
          : s.tenders.map((t) => ({
          label: isDatedCheque(t)
            ? `${chequeSentence(t, s.paidDate, (d) => shortDate(d, stayYear))} · ${formatEuros(t.amountCents / 100)}`
            : `${lineLabel(t)} ${formatEuros(t.amountCents / 100)}`,
          internal: Number(t.internal) === 1,
          ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate, bankedOn: t.bankedOn || null } : {}),
        })),
        shortfall,
        // A prepaid line is the plugin's: its undo is the plugin's gesture, never the split form's « Modifier ».
        edit: canAct && !s.tenders.some((t) => t.method === PREPAID) ? {
          dueCents: s.dueCents,
          tenders: s.tenders.map((t) => ({ method: t.method, amountCents: t.amountCents, internal: Number(t.internal) === 1, ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate, chequeNumber: t.chequeNumber || null } : {}) })),
          shortfallKind: s.shortfallKind || null,
          // Rule 44 — an acompte or an installment is corrected whole too.
          ...(kinds.includes('deposit') || first.targetKind === 'installment' ? { whole: true } : {}),
          ...(first.targetKind === 'installment' ? { noCaisse: true } : {}),
        } : null,
      };
    });
    // The « Notes en séjour » row gathers every note: each settled one keeps its own reste (rule 41).
    const split = (row.split && row.split.settlements) ? row.split : { settlements: [], remainders: [], overpaid: [], methods: SPLIT_METHODS };
    split.settlements.push(...views);
    const noteLabel = first.targetKind === 'midStayNote' ? `Note du ${shortDate(first.paidDate, stayYear)} : ` : '';
    if (dueCents > 0 && canAct) {
      split.remainders.push({
        dueCents,
        targetKind: first.targetKind,
        targetKey: String(first.targetKey),
        label: `${noteLabel}Reste à percevoir ${formatEuros(dueCents / 100)}`,
      });
    }
    // Rule 40 — the amount came down after the payment: what was received beyond it is said, never silently kept.
    if (f.overpaidCents > 0) {
      split.overpaid.push({ label: `${noteLabel}Trop-perçu ${formatEuros(f.overpaidCents / 100)} : le montant a baissé depuis l'encaissement` });
    }
    row.split = split;
    if (first.targetKind !== 'midStayNote') {
      // Rule 8 — a payment made by one cheque says so, and when it reaches the account.
      const alone = list.length === 1 && first.tenders.length === 1 && isDatedCheque(first.tenders[0]) ? first.tenders[0] : null;
      // One line in all is one method: it is named, never « plusieurs moyens ».
      const only = list.length === 1 && first.tenders.length === 1 ? first.tenders[0] : null;
      const paidWords = alone ? chequeSentence(alone, first.paidDate, (d) => shortDate(d, stayYear))
        : `Perçu le ${shortDate(first.paidDate, stayYear)} · ${only ? lineLabel(only) : 'plusieurs moyens'}`;
      row.stateLabel = dueCents > 0 ? 'Perçu en partie' : paidWords;
      if (dueCents > 0) row.tone = 'due';
    }
  }
}

function tidyDetail(detail) {
  if (!detail) return null;
  const out = { ...detail };
  if (Array.isArray(out.warnings) && out.warnings.length === 0) delete out.warnings;
  return Object.keys(out).length === 0 ? null : out;
}

module.exports = { buildLedger, formatEuros, shortDate, pickLink, chequeSentence };
