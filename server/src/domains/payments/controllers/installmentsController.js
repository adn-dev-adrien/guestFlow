/**
 * Installments controller — the plan of a direct reservation (specs/payments/direct-installments.md §3-§4).
 *
 * Decides what the operator may do (rules 1-3, 9a, 11), applies it through the model and the pure rules of
 * `utils/installmentPlan`, and answers with the `installmentPlan` payload the fiche renders. Every
 * dependency is injected so the whole behaviour is testable on an in-memory database.
 *
 * Handlers (mounted by routes/reservations.js):
 *   put      PUT    /:id/installments                       { count } | { dates } | { amounts } | { installmentId, releaseAmount: true }
 *   remove   DELETE /:id/installments
 *   markPaid POST   /:id/installments/:installmentId/payment { paidDate, method }
 * Helpers for the rest of the core:
 *   planFor(reservationId)                the payload (fiche, ledger, responses)
 *   syncAfterSave(reservationId, quote)   rules 7, 8, 13 — inside the fiche's save transaction
 *   platformChangeRefusal(id, platform)   rule 1 — a plan with money in cannot leave the own channels
 *   retireChangedLinks(reservationId)     rule 17 — links that bill an old amount are retired and deactivated
 */

const plan = require('../../pricing/utils/installmentPlan');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { plannedBankDateError } = require('../../pricing/utils/paymentTenders');
const { syncAfterTotalChange } = require('../utils/installmentSync');
const { recordInstallmentPayment } = require('../utils/installmentPayment');
const { validateCollectionDate } = require('../../reservations/utils/arrivalPaymentDate');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { unsettledWithdrawnRefusal } = require('../utils/withdrawnPayments');
const overrideGuard = require('../utils/installmentOverrideGuard');
const staySeams = require('../../reservations/utils/staySeams');
const { referenceNumberOfStay } = require('../../reservations/utils/stayTransferReference');
const installmentsControllerModel = require('../models/installmentsControllerModel');
const stayInstallmentWritesModel = require('../../reservations/models/stayInstallmentWritesModel');

const MANUAL_METHODS = ['transfer', 'cash', 'cheque', 'card', 'other'];
const BUCKET_LINK_TYPES = ['deposit', 'balance', 'full'];
const LIVE_LINK_REFUSALS = {
  deactivation: { error: 'LINK_DEACTIVATION_PENDING', what: 'Ancien lien de paiement pas encore désactivé' },
  open: { error: 'LINK_DEACTIVATION_PENDING', what: 'Ancien lien de paiement pas encore désactivé' },
  lastLook: { error: 'LINK_LAST_LOOK_PENDING', what: 'Ancien lien de paiement en dernière vérification' },
};

const fail = (status, error, message, extra = {}) => ({ status, body: { error, message, ...extra } });

function buildController({
  database,
  installmentsModel,
  paymentLinksModel,
  quoteOf,
  providerReady = () => false,
  deactivateLinks = async () => {},
  // Resolves, or throws `{ message }` when the guest has paid that open link meanwhile.
  assertLinkNotPaid = async () => {},
  emit = () => {},
  todayOf,
  // Rule 63 — the stay's link lock (`reservation:<id>`), shared with the acompte / solde / séjour mints.
  stayLock = (reservationId, work) => require('../utils/paymentRequestService').withStayLinkLock(database, reservationId, work),
}) {
  const stay = (reservationId) => installmentsControllerModel.findReservationsById(database, Number(reservationId));

  const contextOf = (row) => ({ today: todayOf(), startDate: row.startDate });

  // Rule 60 — the acompte collected beside a plan is fine; a collected solde (or a full payment, which collects both) leaves
  // nothing to split.
  const soldeCollected = (row) => [row.balancePaid, row.balancePaidCash].some((flag) => Number(flag || 0) === 1);

  // Rules 4, 60 — what the plan covers: the pre-arrival amount less the acompte already collected.
  const targetOf = (row, quote) => Math.max(0, Math.round(Number(quote.preArrivalAmount || 0) * 100) - plan.collectedDepositCents(row));

  // specs/payments/payment-link-lifecycle.md rule 63 (Adrien, 2026-10-31) — once a plan exists, the only payment that can
  // arrive is an échéance. So no plan is made or resized while an acompte / solde / séjour link of the stay is not
  // known dead at the provider: its deactivation (or last look) still owed, or a payment on it still to settle. An
  // open one is retired by the creation itself (direct-installments rule 35), and refuses only when it is still
  // there after (`openToo`).
  function planBlocker(row, { creating, openToo = false }) {
    const unsettled = unsettledWithdrawnRefusal(database, row.id);
    if (unsettled) return { status: unsettled.httpStatus, error: unsettled.error, message: unsettled.message };
    const live = LIVE_LINK_REFUSALS[paymentLinksModel.liveLinkReasonForStay(row.id, BUCKET_LINK_TYPES, { openToo })];
    if (!live) return null;
    return { status: 409, error: live.error, message: `${live.what} : échéancier ${creating ? 'non créé' : 'inchangé'}.` };
  }

  // Rule 3a — the arrival is less than 3 calendar months away.
  const INSTALLMENTS_TOO_CLOSE = 'Échéancier possible seulement à 3 mois ou plus de l’arrivée.';

  // Rules 1-3 — who may see the card, and who may create a plan.
  function eligibilityOf(row, rows) {
    if (!row || row.kind !== 'reservation') {
      return { eligible: false, canCreate: false, reason: 'Un devis ou une réservation annulée n’a pas d’échéancier.' };
    }
    if (!isDirectChannel(row.platform)) {
      return { eligible: false, canCreate: false, reason: 'Pas d’échéancier sur une réservation de plateforme.' };
    }
    if (rows.length > 0) return { eligible: true, canCreate: false, reason: null };
    if (soldeCollected(row)) {
      return { eligible: true, canCreate: false, reason: 'Un paiement est déjà enregistré sur ce séjour.' };
    }
    const blocker = planBlocker(row, { creating: true });
    if (blocker) return { eligible: true, canCreate: false, reason: blocker.message, blocker };
    if (!plan.installmentsAllowedFor({ anchor: todayOf(), startDate: row.startDate })) {
      return { eligible: true, canCreate: false, reason: INSTALLMENTS_TOO_CLOSE };
    }
    return { eligible: true, canCreate: true, reason: null };
  }

  function linksOf(rows) {
    const byInstallment = new Map();
    for (const row of rows) {
      const open = paymentLinksModel.findOpenForInstallment(row.id);
      if (open) byInstallment.set(row.id, open);
    }
    return byInstallment;
  }

  // Rule 57 (reading of 2026-11-26) — the rest of a closed plan already collected with the arrival complement, in cents: asked
  // again by no gesture of the plan.
  const REST_COLLECTED = 'Le reste de l’échéancier a déjà été encaissé à l’arrivée.';
  function collectedRestCents(row, rows) {
    if (rows.length === 0 || !(Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1)) return 0;
    if (!plan.isClosed(rows)) return 0;
    const scheduled = rows.reduce((sum, r) => sum + Number(r.amountCents || 0), 0);
    return Math.max(0, Math.round(Number(row.installmentsTarget || 0) * 100) - scheduled);
  }

  // Rule 60 — the acompte collected before the plan, as the read-only paid row of the card.
  function depositOf(row) {
    const cents = plan.collectedDepositCents(row);
    if (cents <= 0 || installmentsModel.listFor(row.id).length === 0) return null;
    return {
      amount: cents / 100,
      paidDate: row.depositPaidDate || null,
      method: Number(row.depositPaidCash || 0) === 1 ? 'cash' : null,
    };
  }

  function planFor(reservationId) {
    const row = stay(reservationId);
    if (!row) return null;
    const rows = installmentsModel.listFor(reservationId);
    const eligibility = eligibilityOf(row, rows);
    return plan.buildPlanPayload({
      eligibility,
      rows,
      targetCents: Math.round(Number(row.installmentsTarget || 0) * 100),
      ...contextOf(row),
      linkByInstallment: linksOf(rows),
      canRequest: providerReady(),
      deposit: depositOf(row),
      restCollected: collectedRestCents(row, rows) > 0,
      referenceNumber: referenceNumberOfStay(database, row),
    });
  }

  // The acompte / solde buckets of the stored row follow the plan (rule 5): 0 while it exists, the usual
  // split again once it is gone. Read from the engine, which knows both states.
  function restampBuckets(reservationId) {
    const row = stay(reservationId);
    const quote = quoteOf(row);
    if (!quote || quote.error) return;
    stayInstallmentWritesModel.updateReservationsDepositAmount(database, quote.depositAmount, quote.balanceAmount, quote.depositDueDate || null, quote.balanceDueDate || null, Number(reservationId));
    restampComplement(row, quote);
  }

  // Rules 54, 57 — what a closed plan does not cover reaches the arrival complement with the write that closed it (and
  // leaves it with the one that re-opened it), not with the next save of the fiche. A collected complement or the operator's
  // own amount stays as it is.
  function restampComplement(row, quote) {
    if (typeof quote.complementAmount !== 'number') return;
    if (Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return;
    if (row.complementAmountOverride != null && row.complementAmountOverride !== '') return;
    stayInstallmentWritesModel.updateReservationsComplementAmount(database, quote.complementAmount, Number(row.id));
  }

  async function retireLinksOf(reservationId, installmentIds) {
    const retired = [];
    for (const installmentId of installmentIds) {
      retired.push(...paymentLinksModel.retireForAmountChange(reservationId, 'installment', -1, installmentId));
    }
    if (retired.length === 0) return;
    try { await deactivateLinks(retired); } catch { /* the marker stays: the poll retries */ }
  }

  // Rule 35 — the open links a change is about to abandon: refused when the guest paid one meanwhile.
  async function paidLinkRefusal(links) {
    for (const link of links) {
      try { await assertLinkNotPaid(link); } catch (err) {
        return fail(409, 'LINK_ALREADY_PAID', (err && err.message) || 'Un lien de paiement vient d’être payé : rien n’est modifié.');
      }
    }
    return null;
  }

  const openLinksOf = (reservationId, types) => paymentLinksModel.listForStay(reservationId)
    .filter((l) => l.status === 'open' && types.includes(l.type));

  // Rule 35 — the acompte / solde / full links of the stay die with the buckets they billed.
  async function retireBucketLinks(reservationId) {
    const retired = ['deposit', 'balance', 'full']
      .flatMap((type) => paymentLinksModel.retireForAmountChange(reservationId, type, -1));
    if (retired.length === 0) return;
    try { await deactivateLinks(retired); } catch { /* the marker stays: the poll retries */ }
  }

  // Rule 17 — an open link that no longer bills its installment's amount is abandoned at once; the returned
  // promise (null when there is nothing to deactivate) settles once the provider has been asked.
  function retireChangedLinks(reservationId) {
    const stale = [];
    for (const row of installmentsModel.listFor(reservationId)) {
      stale.push(...paymentLinksModel.retireForAmountChange(reservationId, 'installment', row.amountCents, row.id));
    }
    // …and the links of a plan that no longer exists, still waiting to be deactivated at the provider.
    stale.push(...paymentLinksModel.listRemoteCancelPending()
      .filter((l) => l.type === 'installment' && Number(l.reservationId) === Number(reservationId) && !stale.some((s) => s.id === l.id)));
    if (stale.length === 0) return null;
    return Promise.resolve(deactivateLinks(stale)).catch(() => { /* the marker stays: the poll retries */ });
  }

  async function createOrResize(row, rows, count) {
    const creating = rows.length === 0;
    const eligibility = eligibilityOf(row, rows);
    if (!eligibility.eligible) return fail(409, 'INSTALLMENTS_NOT_ALLOWED', eligibility.reason);
    const locked = (current, currentRows) => currentRows.some((r) => Number(r.paid) === 1) || soldeCollected(current);
    if (locked(row, rows)) return fail(409, 'INSTALLMENTS_LOCKED', 'Un paiement est enregistré : le nombre d’échéances est figé.');
    if (collectedRestCents(row, rows) > 0) return fail(409, 'REST_COLLECTED', REST_COLLECTED);
    if (creating && eligibility.reason === INSTALLMENTS_TOO_CLOSE) return fail(409, 'INSTALLMENTS_NOT_ALLOWED', INSTALLMENTS_TOO_CLOSE);
    const blocker = creating ? eligibility.blocker : planBlocker(row, { creating });
    if (blocker) return fail(blocker.status, blocker.error, blocker.message);
    const stalePaid = await paidLinkRefusal(creating
      ? openLinksOf(row.id, BUCKET_LINK_TYPES)
      : openLinksOf(row.id, ['installment']));
    if (stalePaid) return stalePaid;
    const context = contextOf(row);
    const max = plan.maxCountFor(context);
    if (!Number.isInteger(count) || count < plan.MIN_COUNT || count > max) {
      const text = max < plan.MIN_COUNT ? 'Trop près de l’arrivée pour étaler le paiement.' : `Entre ${plan.MIN_COUNT} et ${max} échéances.`;
      return fail(400, 'INVALID_COUNT', text);
    }
    const quote = quoteOf(row);
    if (!quote || quote.error) return fail(409, 'QUOTE_UNAVAILABLE', 'Le total du séjour est introuvable.');
    const targetCents = targetOf(row, quote);
    const amounts = plan.splitEuros(targetCents, count);
    if (!amounts) return fail(400, 'TOTAL_TOO_LOW', `Total trop faible pour ${count} échéances.`);
    const dates = plan.defaultDates(context, count);

    // Rule 35 — the acompte / solde / séjour links die before the plan exists, so a deactivation that fails
    // leaves no plan beside a link that can still be paid.
    if (creating) await retireBucketLinks(row.id);
    // Rule 63 (review of #911, m1) — read again after the provider round trips: the poll may have booked or
    // found a payment meanwhile.
    const fresh = stay(row.id);
    if (locked(fresh, installmentsModel.listFor(row.id))) return fail(409, 'INSTALLMENTS_LOCKED', 'Un paiement est enregistré : le nombre d’échéances est figé.');
    const after = planBlocker(fresh, { creating, openToo: true });
    if (after) return fail(after.status, after.error, after.message);

    installmentsModel.replacePlan(row.id, dates.map((dueDate, i) => ({ number: i + 1, dueDate, amountCents: amounts[i] })), targetCents);
    await retireLinksOf(row.id, rows.map((r) => r.id));
    restampBuckets(row.id);
    return null;
  }

  function applyDates(row, rows, dates) {
    const today = todayOf();
    const next = rows.map((r) => ({ ...r }));
    const changes = [];
    for (const item of dates) {
      const index = next.findIndex((r) => r.id === Number(item.id));
      if (index < 0) return fail(404, 'INSTALLMENT_NOT_FOUND', 'Échéance introuvable.');
      if (Number(next[index].paid) === 1) return fail(400, 'INSTALLMENT_PAID', `Échéance ${next[index].number} : déjà payée.`, { installmentId: next[index].id });
      const message = plan.validateDate({ installments: next, index, dueDate: item.dueDate, today, startDate: row.startDate });
      if (message) return fail(400, 'INVALID_DATE', message, { field: 'dueDate', installmentId: next[index].id });
      next[index].dueDate = item.dueDate;
      changes.push(next[index]);
    }
    database.transaction(() => {
      for (const changed of changes) installmentsModel.updateRow(changed.id, { dueDate: changed.dueDate, dateEdited: 1 });
    }).immediate();
    return null;
  }

  function applyAmounts(row, rows, amounts) {
    for (const item of amounts) {
      const current = installmentsModel.listFor(row.id);
      const index = current.findIndex((r) => r.id === Number(item.id));
      if (index < 0) return fail(404, 'INSTALLMENT_NOT_FOUND', 'Échéance introuvable.');
      // A frozen plan may sit above the stay (rule 71: only when the unpaid rows cannot absorb a drop): what is
      // typed is shared out of what the plan holds, never out of the lower total.
      const frozen = current.some((r) => Number(r.paid) === 1);
      const basis = frozen
        ? current.reduce((sum, r) => sum + r.amountCents, 0)
        : Math.round(Number(row.installmentsTarget || 0) * 100);
      // Rule 57 (reading of 2026-11-26) — the ceiling of rule 55 leaves out the rest the arrival complement collected.
      const stayCents = Math.round(Number(row.installmentsTarget || 0) * 100) - collectedRestCents(row, current);
      const checked = plan.validateAmount({
        installments: current, index, amountEuros: item.amount, targetCents: basis, stayCents,
      });
      if (checked.error) return fail(400, 'INVALID_AMOUNT', checked.error, { field: 'amount', installmentId: current[index].id });
      // Rule 62 — a hand-set arrival complement cannot carry the rest this typing would leave.
      const planAfter = current.reduce((sum, r, k) => sum + (k === index ? checked.cents : r.amountCents), 0);
      const overridden = overrideGuard.typedAmountRefusal(row, {
        closes: checked.closes,
        shortfallCents: Math.round(Number(row.installmentsTarget || 0) * 100) - planAfter,
      });
      if (overridden) return fail(overridden.status, overridden.error, overridden.message, { installmentId: current[index].id });
      const shares = plan.spreadCents(checked.rest, checked.others.length, { minLast: plan.MIN_SHARE_CENTS });
      database.transaction(() => {
        installmentsModel.updateRow(current[index].id, { amountCents: checked.cents, amountEdited: 1 });
        installmentsModel.applyAmounts(row.id, new Map(checked.others.map((o, k) => [o.number, shares[k]])), {});
      }).immediate();
    }
    return null;
  }

  // Rule 57 — the last unpaid installment of a closed plan adjusts again: its pin goes, it takes the shortfall back.
  function applyRelease(row, rows, installmentId) {
    const target = rows.find((r) => r.id === Number(installmentId));
    if (!target) return fail(404, 'INSTALLMENT_NOT_FOUND', 'Échéance introuvable.');
    if (Number(target.paid) === 1) return fail(400, 'INSTALLMENT_PAID', `Échéance ${target.number} : déjà payée.`, { installmentId: target.id });
    if (collectedRestCents(row, rows) > 0) return fail(409, 'REST_COLLECTED', REST_COLLECTED, { installmentId: target.id });
    const lastUnpaid = [...rows].reverse().find((r) => Number(r.paid) !== 1);
    if (target.id !== lastUnpaid.id || Number(target.amountEdited || 0) !== 1) {
      return fail(409, 'INSTALLMENT_NOT_RELEASABLE', `Échéance ${target.number} : rien à ajuster automatiquement.`, { installmentId: target.id });
    }
    database.transaction(() => {
      installmentsModel.updateRow(target.id, { amountEdited: 0 });
      const result = plan.rebalance({ installments: installmentsModel.listFor(row.id), targetCents: Math.round(Number(row.installmentsTarget || 0) * 100) });
      installmentsModel.applyAmounts(row.id, result.amounts, { clearPins: result.clearPins, unpin: result.unpin, added: result.added });
    }).immediate();
    return null;
  }

  // Rule 33 of domain-privatization — a plan gesture stores figures quoted from the fiche: refused while the plugin that composes the stay is off.
  function composerRefusal(res, id) {
    const refused = staySeams.writeRefusal(database, id);
    if (!refused) return null;
    return res.status(refused.status).json({ error: refused.error, code: refused.code, message: refused.error });
  }

  async function put(req, res) {
    const id = Number(req.params.id);
    const row = stay(id);
    if (!row) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });
    if (composerRefusal(res, id)) return res;
    const rows = installmentsModel.listFor(id);
    const body = req.body || {};
    let refusal;
    const listed = [body.dates, body.amounts].filter(Array.isArray).flat();
    if (listed.some((item) => !item || typeof item !== 'object')) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Nombre, dates ou montants attendus.' });
    }
    if (body.count !== undefined) {
      refusal = await stayLock(id, () => createOrResize(stay(id), installmentsModel.listFor(id), Number(body.count)));
    } else if (Array.isArray(body.dates) || Array.isArray(body.amounts)) {
      const eligibility = eligibilityOf(row, rows);
      if (!eligibility.eligible || rows.length === 0) return res.status(409).json({ error: 'INSTALLMENTS_NOT_ALLOWED', message: eligibility.reason || 'Pas d’échéancier sur cette réservation.' });
      refusal = Array.isArray(body.dates) ? applyDates(row, rows, body.dates) : applyAmounts(row, rows, body.amounts);
      if (!refusal && Array.isArray(body.amounts)) await retireChangedLinks(id);
    } else if (body.releaseAmount === true && body.installmentId !== undefined) {
      const eligibility = eligibilityOf(row, rows);
      if (!eligibility.eligible || rows.length === 0) return res.status(409).json({ error: 'INSTALLMENTS_NOT_ALLOWED', message: eligibility.reason || 'Pas d’échéancier sur cette réservation.' });
      refusal = applyRelease(row, rows, body.installmentId);
      if (!refusal) await retireChangedLinks(id);
    } else {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Nombre, dates ou montants attendus.' });
    }
    if (refusal) return res.status(refusal.status).json(refusal.body);
    if (body.count === undefined && !Array.isArray(body.dates)) restampBuckets(id);
    return res.json({ installmentPlan: planFor(id) });
  }

  async function remove(req, res) {
    const id = Number(req.params.id);
    const row = stay(id);
    if (!row) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });
    if (composerRefusal(res, id)) return res;
    const rows = installmentsModel.listFor(id);
    if (rows.length === 0) return res.json({ installmentPlan: planFor(id) });
    if (rows.some((r) => Number(r.paid) === 1)) {
      return res.status(409).json({ error: 'INSTALLMENTS_LOCKED', message: 'Un paiement est enregistré : l’échéancier ne peut plus être supprimé.' });
    }
    if (collectedRestCents(row, rows) > 0) return res.status(409).json({ error: 'REST_COLLECTED', message: REST_COLLECTED });
    const stalePaid = await paidLinkRefusal(openLinksOf(id, ['installment']));
    if (stalePaid) return res.status(stalePaid.status).json(stalePaid.body);
    installmentsModel.deletePlan(id);
    await retireLinksOf(id, rows.map((r) => r.id));
    restampBuckets(id);
    return res.json({ installmentPlan: planFor(id) });
  }

  function markPaid(req, res) {
    const id = Number(req.params.id);
    const installmentId = Number(req.params.installmentId);
    const row = stay(id);
    const installment = installmentsModel.findById(installmentId);
    if (!row || !installment || installment.reservationId !== id) {
      return res.status(404).json({ error: 'INSTALLMENT_NOT_FOUND', message: 'Échéance introuvable.' });
    }
    if (row.kind !== 'reservation') return res.status(409).json({ error: 'RESERVATION_NOT_ACTIVE', message: 'Cette réservation n’est plus active.' });
    if (Number(installment.paid) === 1) return res.status(409).json({ error: 'ALREADY_PAID', message: 'Cette échéance est déjà payée. Relire la fiche.' });
    // specs/payments/mixed-method-payments.md rules 1, 12 — the installment paid with several methods: validated first,
    // recorded as 'mixed', its lines in the settlement.
    const split = req.body && req.body.tenders !== undefined;
    const today = todayOf();
    const rawDate = req.body && req.body.paidDate;
    let paidDate = today;
    if (rawDate !== undefined && rawDate !== null && rawDate !== '') {
      const checked = validateCollectionDate(rawDate, { today, invalidReason: 'Date invalide.' });
      if (!checked.ok) return res.status(400).json({ error: checked.reason, code: 'INVALID_PAYMENT_DATE', field: 'paidDate' });
      paidDate = String(rawDate).slice(0, 10);
    }
    let prepared = null;
    if (split) {
      prepared = require('../utils/paymentSettlementService').prepareSettlement({
        tenders: req.body.tenders, dueCents: installment.amountCents, shortfall: req.body.shortfall,
        reservationId: id, target: { kind: 'installment', installmentNumber: installment.number }, date: paidDate,
      });
      if (!prepared.ok) {
        return res.status(prepared.status || 400).json({ error: prepared.error, message: prepared.error, field: prepared.field, ...(prepared.code ? { code: prepared.code } : {}) });
      }
    }
    // specs/payments/cheque-planned-bank-date.md rule 6 — one cheque stays a cheque, its planned date on the settlement's line.
    const oneCheque = split && prepared.lines.length === 1 && prepared.lines[0].method === 'cheque';
    const method = split ? (oneCheque ? 'cheque' : 'mixed') : String((req.body && req.body.method) || 'transfer');
    if (!split && !MANUAL_METHODS.includes(method)) return res.status(400).json({ error: 'INVALID_METHOD', message: 'Mode de paiement invalide.' });
    // Rule 4 — a cheque always carries its planned date: it comes as a line.
    if (!split && method === 'cheque') {
      const error = plannedBankDateError('cheque', null, paidDate);
      return res.status(400).json({ error, message: error, field: 'plannedBankDate' });
    }
    const outcome = recordInstallmentPayment({ db: database, emit }, { installmentId, paidDate, method });
    if (split) {
      // Paid in the meantime by another path (a link, a second tab): these lines did not pay it.
      if (!outcome.flipped) return res.status(409).json({ error: 'ALREADY_PAID', message: 'Cette échéance est déjà payée. Relire la fiche.' });
      const recorded = require('../utils/paymentSettlementService').record({
        reservationId: id, targetKind: 'installment', targetKey: installmentId, paidDate, prepared,
        parts: [{ kind: 'installment', key: installmentId, amountCents: Number(installment.amountCents) }],
      });
      if (!recorded.ok) {
        installmentsModel.markUnpaid(installmentId);
        return res.status(recorded.status).json({ error: recorded.error, message: recorded.error });
      }
    }
    return res.json({ installmentPlan: planFor(id) });
  }

  // Rules 7, 8, 13 — called inside the transaction of the fiche's save, once the row holds the new total.
  function syncAfterSave(reservationId, quote) {
    const rows = installmentsModel.listFor(reservationId);
    if (rows.length === 0) return;
    const row = stay(reservationId);
    if (row.kind !== 'reservation' || !isDirectChannel(row.platform)) {
      // Retired locally with the deactivation marker first: the poll deactivates them at the provider.
      for (const installment of rows) paymentLinksModel.retireForAmountChange(reservationId, 'installment', -1, installment.id);
      installmentsModel.deletePlan(reservationId);
      return;
    }
    syncAfterTotalChange(database, reservationId, {
      targetCents: targetOf(row, quote),
      startDate: row.startDate,
    });
  }

  /**
   * What the unpaid installments would take on if this save went through, in euros: the same rebalance
   * syncAfterSave runs (rules 7-9a), read without writing; 0 without a plan or when the save leaves the own
   * channels (the plan is then deleted). Reading of 2026-11-06 (audit R26 D21 review L3) of
   * specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20.
   */
  function planClaimOf(reservationId, quote, platform) {
    const rows = installmentsModel.listFor(reservationId);
    if (rows.length === 0 || !isDirectChannel(platform)) return 0;
    const { amounts } = plan.rebalance({ installments: rows, targetCents: targetOf(stay(reservationId), quote) });
    const cents = rows.filter((r) => Number(r.paid) !== 1)
      .reduce((sum, r) => sum + amounts.get(r.number) - Number(r.amountCents), 0);
    return Math.max(0, cents) / 100;
  }

  // Rule 1 — money already collected through the plan keeps the reservation on the own channels.
  function platformChangeRefusal(reservationId, platform) {
    if (isDirectChannel(platform)) return null;
    if (!installmentsModel.listFor(reservationId).some((r) => Number(r.paid) === 1)) return null;
    return {
      status: 409,
      body: { error: 'Une échéance est déjà payée : la réservation reste en direct.', code: 'INSTALLMENTS_LOCKED' },
    };
  }

  // Rule 22 — the unpaid installments three days past their due date, for the collection alert.
  function lateInstallments(today) {
    return installmentsModel.listLate({ cutoff: addDaysToIsoDate(today, -plan.LATE_AFTER_DAYS), today });
  }

  // specs/payments/quote-full-or-installments.md rules 16-17 — the plan a guest chose by paying the Acompte of a devis: the dates and amounts
  // are the ones PRINTED on the devis, not today's defaults. The stay is brand new (no money, no link of its own): the guards of a
  // creation from the fiche have nothing to judge.
  function createFromSchedule(reservationId, rows, targetCents) {
    installmentsModel.replacePlan(reservationId, rows, targetCents);
    restampBuckets(reservationId);
  }

  return { eligibilityOf, planFor, put, remove, markPaid, syncAfterSave, planClaimOf, platformChangeRefusal, retireChangedLinks, lateInstallments, createFromSchedule };
}

// The controller bound to the application's database, built on first use so that requiring this module
// (the pricing path, the tests) never opens it.
let bound = null;
function bind() {
  if (bound) return bound;
  const database = require('../../../database');
  const paymentLinksModel = require('../models/paymentLinksModel');
  const paymentProviders = require('../utils/paymentProviders');
  const { quoteStoredReservation } = require('../../reservations/utils/storedReservationQuote');
  bound = buildController({
    database,
    installmentsModel: require('../models/installmentsModel'),
    paymentLinksModel,
    // The stay as its fiche prices it on a save.
    quoteOf: (row) => quoteStoredReservation(database, row),
    providerReady: () => Boolean(paymentProviders.active()),
    deactivateLinks: (links) => require('../utils/paymentLinkDeactivation').deactivateAbandonedLinks(links, { paymentLinksModel }),
    assertLinkNotPaid: (link) => require('../utils/paymentLinkDeactivation').assertNotPaid(link, paymentProviders.active()),
    emit: require('../../settings/ports/pluginHost').emit,
    todayOf: require('../../../shared/localDate').todayIso,
  });
  return bound;
}

const delegate = (name) => (...args) => bind()[name](...args);

module.exports = {
  buildController,
  MANUAL_METHODS,
  planFor: delegate('planFor'),
  put: delegate('put'),
  remove: delegate('remove'),
  markPaid: delegate('markPaid'),
  syncAfterSave: delegate('syncAfterSave'),
  planClaimOf: delegate('planClaimOf'),
  platformChangeRefusal: delegate('platformChangeRefusal'),
  retireChangedLinks: delegate('retireChangedLinks'),
  lateInstallments: delegate('lateInstallments'),
  createFromSchedule: delegate('createFromSchedule'),
};
