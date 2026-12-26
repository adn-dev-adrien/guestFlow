/**
 * `/api/gift-vouchers/**` — the operator's side (specs/gift-vouchers/gift-vouchers.md rules 24-28, §4.3). Thin handlers over the models
 * and rules: they validate the shape of what they receive, ask the models, and answer. Every action that changes a voucher
 * writes a movement carrying its author (rule 25). A voucher is sold through the same `offerService` as on the site (specs/gift-vouchers/gift-voucher-campaigns.md
 * rules 41, 52): this side adds the session and the three outcomes — « Payé », « Offert », « Envoyer un lien ».
 */

const crypto = require('crypto');
const code = require('../code');
const rules = require('../voucherRules');
const { presentMovement, actorNameOf } = require('../movementView');
const { statusOf, LINK_MINUTES, REQUEST_LINK_MINUTES } = require('../offerService');
const { paymentLinkFacts } = require('../mailTemplate');
const { DOCUMENT_REFUSALS } = require('../documentRefusals');
const { contentLines } = require('../contentsText');

const OUTCOMES = Object.freeze(['paid', 'offered', 'link']);
const REQUEST_KEYS = Object.freeze(['slug', 'composition', 'title', 'validityMonths', 'offeredAddOns', 'extraTimeMaxMinutes', 'extraMinutes', 'addOns', 'amountCents', 'period', 'people']);
const MAX_REASON = 200;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const REFUSALS = Object.freeze({
  BODY_INVALID: [400, 'Corps de requête invalide.'],
  FIELD_INVALID: [400, 'Champ invalide.'],
  AMOUNT_INVALID: [400, 'Montant invalide : un nombre entier de centimes.'],
  VOUCHER_AMOUNT_OUT_OF_BOUNDS: [400, 'Montant hors des bornes.'],
  EMAIL_INVALID: [400, 'Adresse e-mail invalide.'],
  RECIPIENT_FIRST_NAME_REQUIRED: [400, 'Le prénom du destinataire est demandé.'],
  RECIPIENT_LAST_NAME_REQUIRED: [400, 'Le nom du destinataire est demandé.'],
  OUTCOME_INVALID: [400, 'Issue invalide : payé, offert ou envoyer un lien.'],
  PAYMENT_METHOD_INVALID: [400, 'Moyen de paiement inconnu.'],
  DATE_INVALID: [400, 'Date invalide.'],
  DATE_NOT_IN_FUTURE: [400, 'La nouvelle date doit être dans le futur.'],
  DATE_IN_FUTURE: [400, 'La date de vente ne peut pas être dans le futur.'],
  REASON_REQUIRED: [400, 'Un motif est demandé.'],
  VOUCHER_NOT_FOUND: [404, 'Bon introuvable.'],
  VOUCHER_CANCELLED: [409, 'Ce bon est annulé.'],
  VOUCHER_ALREADY_PAID: [409, 'Ce bon est déjà payé.'],
  PAYMENT_LINK_OPEN: [409, 'Le lien de paiement envoyé est encore valable : la demande pourra être écartée 48 h après l’envoi.'],
  VOUCHER_ALREADY_REDEEMED: [409, 'Ce bon a déjà servi : il ne peut plus être annulé.'],
  HOLD_NOT_FOUND: [404, 'Réservation introuvable.'],
  HOLD_NOT_OPEN: [409, 'Cette réservation est déjà libérée.'],
  HOLD_QUOTE_IS_STAY: [409, 'Le devis est devenu un séjour : la réservation ne se libère plus.'],
  VOUCHER_NOT_USABLE: [409, 'Ce bon n’est plus utilisable (utilisé, expiré ou annulé) : il ne peut plus être téléchargé ni renvoyé.'],
  VOUCHER_EXPIRED: [409, 'Ce bon est expiré : il ne peut plus être annulé.'],
  CANCEL_FORCE_REQUIRED: [409, 'Le délai de rétractation de 14 jours est écoulé : annuler ce bon est un geste commercial, à confirmer avec un motif.'],
  VOUCHER_NOT_CANCELLED: [409, 'Seul un bon annulé peut être supprimé.'],
  REFUND_STILL_OWED: [409, 'Marquer d’abord le remboursement effectué.'],
  REFUND_NOT_FOUND: [404, 'Remboursement introuvable.'],
  REFUND_ALREADY_SETTLED: [409, 'Ce remboursement est déjà marqué comme effectué.'],
  NO_EMAIL: [409, 'Aucune adresse e-mail sur ce bon.'],
  ...DOCUMENT_REFUSALS,
  BALANCE_BELOW_ZERO: [422, 'Le solde ne peut pas passer sous 0.'],
  BALANCE_ABOVE_ISSUED: [422, 'Le solde ne peut pas dépasser le montant du bon.'],
  MAIL_FAILED: [502, 'L’e-mail n’est pas parti.'],
  INTERNAL_CASH_INVALID: [400, 'La caisse interne ne concerne qu’une vente en espèces.'],
  TEMPLATE_DISABLED: [409, 'Le modèle de l’e-mail est désactivé.'],
  ENGLISH_VERSION_MISSING: [409, 'Version anglaise du modèle manquante : la rédiger dans E-mails › Modèles, ou passer le client en français.'],
});

const LINK_KIND = 'voucher-link';
const LINK_LABEL = 'Lien de paiement du bon';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class Refusal extends Error {
  constructor(refusalCode, field = null) {
    super(refusalCode);
    this.code = refusalCode;
    this.field = field;
  }
}

/** An optional text of at most `max` characters; a non-string is refused, never coerced (the reason of a correction). */
function optionalText(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new Refusal('FIELD_INVALID');
  return value.trim();
}

function buildAdminController({
  orders, vouchers, movements, refunds, redemption, documents, offerService, campaigns, transaction, paymentMethods, userName = () => null, decrypt, receipt, sendTemplate, now = () => new Date(), terms = null, siteOrigin = () => '', uses = null, unused = null, lapseUses = () => {}, invoicing = null, invoiceMail = null, isConverted = () => false, quoteNumberOf = () => null,
}) {
  const today = () => rules.parisDate(now());
  const actorOf = (req) => `user:${req.user && req.user.id ? req.user.id : 'unknown'}`;
  const idOf = (req) => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 ? n : null; };

  function answer(res, error) {
    const refusal = REFUSALS[error && error.code];
    if (!refusal) throw error;
    return res.status(refusal[0]).json({ error: refusal[1], code: error.code, ...(error.field ? { field: error.field } : {}) });
  }

  /** A refusal of the shared sale service: the operator's own sentence for a code this side words, else the service's. */
  function answerSale(res, result) {
    const known = REFUSALS[result.code];
    return res.status(known ? known[0] : statusOf(result.code)).json({
      error: known ? known[1] : result.message, code: result.code, ...(result.errors ? { errors: result.errors } : {}),
    });
  }

  const guarded = (handler) => async (req, res) => {
    try {
      return await handler(req, res);
    } catch (error) {
      return answer(res, error);
    }
  };

  const bodyOf = (req) => {
    if (!isObject(req.body)) throw new Refusal('BODY_INVALID');
    return req.body;
  };

  const stateOf = (v) => rules.stateOf({ voucher: v, balanceCents: v.balanceCents, today: today() });

  /** Rule 42 — the day a voucher was used for a booking and the fiche it opened, for the list's « Utilisé le » column. */
  function usedOf(v) {
    const booked = uses ? uses.bookedOf(v.id) : null;
    return { usedOn: booked ? rules.parisDate(new Date(booked.settledAt)) : null, bookingId: booked ? booked.bookingId : null };
  }

  const summary = (v) => ({
    id: v.id,
    number: v.number,
    kind: rules.contentsOf(v).kind,
    campaignId: v.campaignId,
    campaignName: v.campaignId && campaigns.find(v.campaignId) ? campaigns.find(v.campaignId).name : null,
    offered: v.paymentMethod === rules.OFFERED_METHOD,
    state: stateOf(v),
    amountCents: v.amountCents,
    // Promo codes rule 17 — what the buyer paid and the code behind it; the contents and the balance keep the face value.
    paidCents: rules.paidCentsOf(v),
    promo: v.promoCode ? { code: v.promoCode, discountCents: Number(v.discountCents) || 0, label: `Code promo ${v.promoCode} : −${rules.formatEuros(Number(v.discountCents) || 0)}` } : null,
    balanceCents: v.balanceCents,
    issuedAt: v.issuedAt,
    expiresOn: v.expiresOn,
    cancelledAt: v.cancelledAt,
    buyerEmail: v.email,
    senderName: v.senderName,
    recipientFirstName: v.recipientFirstName,
    recipientLastName: v.recipientLastName,
    recipientLabel: [v.recipientFirstName, v.recipientLastName].filter(Boolean).join(' '),
    source: v.source,
    paymentMethod: v.paymentMethod,
    mailSentAt: v.mailSentAt,
    mailError: v.mailError,
    canDownload: rules.isUsable(stateOf(v)),
    contentsText: contentLines(v).join(' · '),
    ...usedOf(v),
  });

  const find = (req) => {
    const id = idOf(req);
    const v = id ? vouchers.find(id) : null;
    if (!v || v.deletedAt) throw new Refusal('VOUCHER_NOT_FOUND');
    return v;
  };

  const readCode = (v) => {
    const read = decrypt(v.codeEncrypted);
    return read.ok ? read.value : null;
  };

  /** Rule 29 — the session a recipient booked with the voucher, for the link to its fiche. */
  const bathOf = (v) => {
    const booked = uses ? uses.bookedOf(v.id) : null;
    return booked ? {
      bookingId: booked.bookingId, date: booked.date, startTime: booked.startTime, endTime: booked.endTime, usedOn: rules.parisDate(new Date(booked.settledAt)),
    } : null;
  };

  /** Rule 15 — « Écart non utilisé » : what the voucher paid for that the client did not take, at the day's prices. */
  const unusedOf = (v) => {
    const rows = unused ? unused.listByVoucher(v.id) : [];
    return {
      unusedCents: rows.reduce((sum, row) => sum + row.valueCents, 0),
      unused: rows.map((row) => ({ label: row.label, valueCents: row.valueCents, on: rules.parisDate(new Date(row.at)) })),
    };
  };

  /** Delete spec rules 1-2, judged here so the client only renders. */
  const deleteRefusalOf = (v) => rules.deleteRefusal({ state: stateOf(v), refunds: refunds.listByVoucher(v.id) });

  /** Delete spec rule 17 — why « Annuler le bon » is off, in the server's own words; null while the voucher can be cancelled or already is. */
  const cancelHintOf = (v) => {
    if (v.cancelledAt) return null;
    if (movements.hasKind(v.id, 'redeem')) return REFUSALS.VOUCHER_ALREADY_REDEEMED[1];
    return stateOf(v) === 'expired' ? REFUSALS.VOUCHER_EXPIRED[1] : null;
  };

  const detail = (v) => {
    const plain = readCode(v);
    return {
      ...summary(v),
      message: v.message,
      contents: rules.contentsOf(v),
      contentLines: contentLines(v),
      refundCents: summary(v).offered ? 0 : v.balanceCents,
      oneShot: Boolean(v.campaignId && campaigns.find(v.campaignId) && campaigns.find(v.campaignId).oneShot),
      vatLines: summary(v).offered ? [] : rules.vatLinesOf(v),
      vat: summary(v).offered || rules.vatLinesOf(v).length !== 1 ? null : rules.vatLinesOf(v)[0],
      codeMasked: plain ? code.mask(plain) : null,
      canDelete: deleteRefusalOf(v) === null,
      deleteHint: v.cancelledAt && deleteRefusalOf(v) === 'REFUND_STILL_OWED' ? REFUSALS.REFUND_STILL_OWED[1] : null,
      canCancel: !v.cancelledAt && !movements.hasKind(v.id, 'redeem') && stateOf(v) !== 'expired',
      cancelHint: cancelHintOf(v),
      withdrawal: summary(v).offered ? null : rules.withdrawalOf({ paidOn: rules.parisDate(new Date(v.issuedAt)), today: today() }),
      cancelReason: v.cancelReason,
      cancelForced: Boolean(v.cancelForced),
      internalCash: Number(v.internalCash) === 1,
      invoice: invoicing ? invoicing.view(v) : null,
      bath: bathOf(v),
      ...unusedOf(v),
      refunds: refunds.listByVoucher(v.id).map((r) => ({
        id: r.id,
        amountCents: r.amountCents,
        openedOn: rules.parisDate(new Date(r.openedAt)),
        settledOn: r.settledAt ? rules.parisDate(new Date(r.settledAt)) : null,
        settledBy: r.settledBy ? actorNameOf(r.settledBy, userName) : null,
      })),
      movements: [
        ...movements.list(v.id).map((m) => ({
          ...presentMovement(m, userName),
          ...(m.kind === 'hold' ? { releasable: redemption.isReleasable(m, isConverted), quoteNumber: m.devisId == null ? null : quoteNumberOf(m.devisId) } : {}),
        })),
        ...refunds.listByVoucher(v.id).filter((r) => r.settledAt).map((r) => ({
          id: `refund:${r.id}`,
          kind: 'refundSettled',
          label: 'Remboursement effectué',
          amountCents: r.amountCents,
          date: rules.parisDate(new Date(r.settledAt)),
          actorName: actorNameOf(r.settledBy, userName),
          reservationId: null,
          note: null,
        })),
      ],
    };
  };

  const list = guarded((req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (state && !rules.STATES.includes(state)) throw new Refusal('FIELD_INVALID');
    const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
    if (kind && !['lodging', 'resource'].includes(kind)) throw new Refusal('FIELD_INVALID');
    const campaignId = typeof req.query.campaignId === 'string' && req.query.campaignId ? Number(req.query.campaignId) : null;
    if (campaignId !== null && !Number.isInteger(campaignId)) throw new Refusal('FIELD_INVALID');
    // Delete spec rules 10, 12 — « Tous » hides the finished vouchers unless `finished=1`; a chosen state is shown whatever the flag.
    const showFinished = req.query.finished === '1';
    const all = vouchers.listAll().map((v) => ({ v, row: summary(v) }));
    const outstandingCents = all.filter(({ row }) => row.state !== 'cancelled').reduce((sum, { row }) => sum + row.balanceCents, 0);
    const matching = all.filter(({ row, v }) => (!kind || row.kind === kind)
      && (campaignId === null || row.campaignId === campaignId)
      && (!q || [v.number, v.email, v.senderName, v.recipientFirstName, v.recipientLastName, row.recipientLabel].some((field) => String(field || '').toLowerCase().includes(q))));
    const finishedCount = matching.filter(({ row }) => rules.isFinished(row.state)).length;
    const items = matching
      .filter(({ row }) => (state ? row.state === state : showFinished || !rules.isFinished(row.state)))
      .map(({ row }) => row);
    return res.json({
      items, outstandingCents, finishedCount, paymentMethods: paymentMethods(), campaigns: campaigns.list().map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    });
  });

  const read = guarded((req, res) => res.json(detail(find(req))));

  /** The voucher asked for, as the sale service reads it: a campaign's slug (none = the lodging voucher) or a one-shot composition, with what the buyer chose. */
  const requestOf = (body) => Object.fromEntries(REQUEST_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

  // Rule 37 — paying the link accepts the terms of the voucher's activity: the mail names them and links their current version.
  function termsUrlOfActivity(activity) {
    const current = activity && terms ? terms.current(activity) : null;
    const origin = String(siteOrigin() || '').trim().replace(/\/+$/, '');
    if (!current || !origin) return '';
    return activity === 'lodging' ? `${origin}/cgv/?v=${current.version}` : `${origin}/cgv/?activity=${encodeURIComponent(activity)}&v=${current.version}`;
  }

  function termsUrlOf(request) {
    const found = offerService.activityOf(request, { admin: true });
    return found.ok ? termsUrlOfActivity(found.activity) : '';
  }

  const linkMinutesOf = (order) => (order && order.paymentRequestedAt ? REQUEST_LINK_MINUTES : LINK_MINUTES);
  const partiesLabelOf = (value) => value.senderName || `${value.recipientFirstName} ${value.recipientLastName}`.trim();

  async function sendLink({
    orderId, email, language, url, label, termsUrl, clientLabel = '', validityMinutes = LINK_MINUTES,
  }) {
    const facts = paymentLinkFacts({
      url, label, termsUrl, language: language === 'en' ? 'en' : 'fr', validityMinutes,
    });
    let done;
    try {
      // The operator's click: an English client with no English side is refused, never mailed in French (specs/emails/outside-stay-email-log.md rule 19).
      done = await sendTemplate({
        stableKey: 'voucher_payment_link',
        to: email,
        lang: language === 'en' ? 'en' : 'fr',
        vars: facts.vars,
        flags: facts.flags,
        key: `gift-voucher-link:${orderId}`,
        onEnglishMissing: 'refuse',
        record: {
          kind: LINK_KIND, label: LINK_LABEL, mailKey: `gift-voucher-link:${orderId}`, clientLabel, placeLabel: 'Commande de bon',
        },
      });
    } catch (error) {
      throw new Refusal(error && error.code === 'ENGLISH_VERSION_MISSING' ? 'ENGLISH_VERSION_MISSING' : 'MAIL_FAILED');
    }
    if (done && done.skipped === 'disabled') throw new Refusal('TEMPLATE_DISABLED');
  }

  const create = guarded(async (req, res) => {
    const body = bodyOf(req);
    const outcome = body.outcome === undefined ? 'paid' : body.outcome;
    if (!OUTCOMES.includes(outcome)) throw new Refusal('OUTCOME_INVALID');
    const parties = offerService.partiesOf(body, { emailRequired: outcome === 'link' });
    if (!parties.ok) throw new Refusal(parties.code, parties.field);
    const actor = actorOf(req);
    if (outcome === 'link') {
      const created = offerService.createOrder({
        request: requestOf(body), parties: parties.value, source: 'site', createdBy: actor, admin: true,
      });
      if (!created.ok) return answerSale(res, created);
      const started = await offerService.startPayment(created.order.id);
      if (!started.ok) return answerSale(res, started);
      await sendLink({
        orderId: created.order.id, email: parties.value.email, language: parties.value.language, url: started.url, label: started.label, termsUrl: termsUrlOf(requestOf(body)), clientLabel: partiesLabelOf(parties.value),
      });
      return res.status(201).json({
        orderId: created.order.id, outcome, emailedTo: parties.value.email, totalCents: started.totalCents,
      });
    }
    if (outcome === 'paid' && (typeof body.paymentMethod !== 'string' || !paymentMethods().some((m) => m.value === body.paymentMethod))) throw new Refusal('PAYMENT_METHOD_INVALID');
    let issueDate = today();
    if (body.date !== undefined && body.date !== null) {
      if (typeof body.date !== 'string' || !rules.isIsoDate(body.date)) throw new Refusal('DATE_INVALID');
      if (body.date > issueDate) throw new Refusal('DATE_IN_FUTURE');
      issueDate = body.date;
    }
    // Online-sale-invoices rule 7 — « Caisse interne » belongs to a sale in cash, and to nothing else.
    if (body.internalCash !== undefined && typeof body.internalCash !== 'boolean') throw new Refusal('FIELD_INVALID', 'internalCash');
    const internalCash = body.internalCash === true;
    if (internalCash && !(outcome === 'paid' && body.paymentMethod === 'cash')) throw new Refusal('INTERNAL_CASH_INVALID', 'internalCash');
    const issued = offerService.issueDirect({
      request: requestOf(body), parties: parties.value, outcome, paymentMethod: body.paymentMethod, actor, issueDate, internalCash,
    });
    if (!issued.ok) return answerSale(res, issued);
    // Rule 6 — invoiced right after the sale is recorded; never awaited (Qonto's latency is not the desk's), never able to fail the sale: the detail answers « Facture en attente » and the hourly job retries.
    if (invoicing) invoicing.issueAtSale(issued.voucherId).catch(() => {});
    return res.status(201).json(detail(vouchers.find(issued.voucherId)));
  });

  // Rules 19, 23-28 — the voucher's invoice: issued again (with the address Qonto asked for), joined to a transaction, seen, opened in Qonto, sent by e-mail.
  const failInvoice = (res, result) => res.status(result.status).json({ error: result.error, code: result.code });

  const issueInvoice = guarded(async (req, res) => {
    const v = find(req);
    const result = await invoicing.issue(v.id);
    if (result.error) return failInvoice(res, result);
    return res.json({ ok: true, invoice: result.invoice });
  });

  const attachInvoice = guarded(async (req, res) => {
    const v = find(req);
    const body = isObject(req.body) ? req.body : {};
    const transactionId = typeof body.transactionId === 'string' && body.transactionId.trim() ? body.transactionId.trim() : null;
    const result = await invoicing.attach(v.id, { transactionId });
    if (result.error) return failInvoice(res, result);
    return res.json({ ok: true, attachment: result.attachment });
  });

  const invoicePdf = guarded(async (req, res) => {
    const result = await invoicing.invoicePdf(find(req).id);
    if (result.error) return failInvoice(res, result);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${result.fileName}"`, 'Cache-Control': 'private, no-store' });
    return res.send(Buffer.from(result.bytes));
  });

  const invoiceAppUrl = guarded(async (req, res) => {
    const result = await invoicing.invoiceAppUrl(find(req).id);
    if (result.error) return failInvoice(res, result);
    return res.json({ url: result.url });
  });

  const previewInvoiceMail = guarded(async (req, res) => {
    const { status, body } = await invoiceMail.preview(find(req).id, isObject(req.body) ? req.body : {});
    return res.status(status).json(body);
  });

  const sendInvoiceMail = guarded(async (req, res) => {
    const { status, body } = await invoiceMail.send(find(req).id, isObject(req.body) ? req.body : {});
    return res.status(status).json(body);
  });

  const key = (kind, id) => `${kind}:${id}:${crypto.randomUUID()}`;

  const live = (v) => {
    if (v.cancelledAt) throw new Refusal('VOUCHER_CANCELLED');
    return v;
  };

  const extend = guarded((req, res) => {
    const v = live(find(req));
    const { expiresOn } = bodyOf(req);
    const refusal = rules.extensionRefusal({ expiresOn, today: today() });
    if (refusal) throw new Refusal(refusal);
    transaction(() => {
      movements.append({
        voucherId: v.id, kind: 'extend', actor: actorOf(req), note: `${v.expiresOn} → ${expiresOn}`, idempotencyKey: key('extend', v.id),
      });
      vouchers.setExpiry(v.id, expiresOn);
    });
    return res.json(detail(vouchers.find(v.id)));
  });

  /**
   * Rules 39, 54 — « Annuler le bon »: the holds go back, the balance leaves, and the paid amount becomes a refund line the books carry as an avoir dated today. Within the 14 days
   * of the payment it is a withdrawal; after them only a goodwill cancellation (`force` with a reason). A voucher given away has no payment, so no refund and no period.
   */
  const cancel = guarded((req, res) => {
    const body = isObject(req.body) ? req.body : {};
    if (body.force !== undefined && typeof body.force !== 'boolean') throw new Refusal('FIELD_INVALID');
    const reason = optionalText(body.reason, MAX_REASON);
    const v = live(find(req));
    if (movements.hasKind(v.id, 'redeem')) throw new Refusal('VOUCHER_ALREADY_REDEEMED');
    if (stateOf(v) === 'expired') throw new Refusal('VOUCHER_EXPIRED');
    const offered = v.paymentMethod === rules.OFFERED_METHOD;
    const late = !offered && !rules.withdrawalOf({ paidOn: rules.parisDate(new Date(v.issuedAt)), today: today() }).open;
    if (late && body.force !== true) throw new Refusal('CANCEL_FORCE_REQUIRED');
    if (late && !reason) throw new Refusal('REASON_REQUIRED');
    transaction(() => {
      lapseUses(v.id);
      redemption.releaseHoldsOf(v.id, 'cancelled');
      const owed = movements.balanceOf(v.id);
      movements.append({
        voucherId: v.id, kind: 'cancel', amountCents: -owed, actor: actorOf(req), note: reason || null, idempotencyKey: `cancel:${v.id}`,
      });
      vouchers.setCancelled(v.id, now().toISOString(), { reason: reason || null, forced: late });
      // The refund is money given back: never above what the buyer paid (a voucher bought with a promo code).
      const refundCents = offered ? 0 : Math.min(owed, rules.paidCentsOf(v));
      if (refundCents > 0) refunds.open({ voucherId: v.id, amountCents: refundCents });
    });
    return res.json(detail(vouchers.find(v.id)));
  });

  /** Unpaid-quote spec rule 2 — « Remettre en service »: one hold of a quote that is not a stay is given back, with who did it. */
  const releaseHold = guarded((req, res) => {
    const v = find(req);
    const result = redemption.releaseByHand({
      voucherId: v.id, movementId: Number(req.params.movementId), actor: actorOf(req), isConverted,
    });
    if (!result.ok) throw new Refusal(result.code);
    return res.json(detail(vouchers.find(v.id)));
  });

  /** Delete spec rules 1-5 — « Supprimer le bon »: a cancelled voucher whose refund is made leaves every screen; its sale, avoir and ledger stay in the books. */
  const remove = guarded((req, res) => {
    const v = find(req);
    const refusal = deleteRefusalOf(v);
    if (refusal) throw new Refusal(refusal);
    if (!vouchers.setDeleted(v.id, now().toISOString(), actorOf(req))) throw new Refusal('VOUCHER_NOT_FOUND');
    return res.json({ ok: true });
  });

  /** Rule 54 — the operator made the transfer: the refund line is marked settled, with their name. */
  const settleRefund = guarded((req, res) => {
    const v = find(req);
    const refund = refunds.find(req.params.rid);
    if (!refund || refund.voucherId !== v.id) throw new Refusal('REFUND_NOT_FOUND');
    if (!refunds.settle(refund.id, actorOf(req))) throw new Refusal('REFUND_ALREADY_SETTLED');
    return res.json(detail(vouchers.find(v.id)));
  });

  const adjust = guarded((req, res) => {
    const v = live(find(req));
    const body = bodyOf(req);
    const reason = optionalText(body.reason, MAX_REASON);
    if (!reason) throw new Refusal('REASON_REQUIRED');
    if (typeof body.amountCents !== 'number' || !Number.isSafeInteger(body.amountCents) || body.amountCents === 0) throw new Refusal('AMOUNT_INVALID');
    try {
      movements.append({
        voucherId: v.id, kind: 'adjust', amountCents: body.amountCents, actor: actorOf(req), note: reason, idempotencyKey: key('adjust', v.id),
      });
    } catch (error) {
      if (error.code === 'MOVEMENT_AMOUNT_INVALID') throw new Refusal('AMOUNT_INVALID');
      throw error;
    }
    return res.json(detail(vouchers.find(v.id)));
  });

  /** Rule 26 — every way the operator reads a voucher's code (the dialog, the PDF, the print sheets) leaves a `reveal` movement with its author. */
  const traceReveal = (req, v, note = null) => movements.append({
    voucherId: v.id, kind: 'reveal', actor: actorOf(req), note, idempotencyKey: key('reveal', v.id),
  });

  const reveal = guarded((req, res) => {
    const v = find(req);
    const plain = readCode(v);
    if (!plain) throw new Refusal('CODE_UNREADABLE');
    traceReveal(req, v);
    res.set('Cache-Control', 'no-store');
    return res.json({ code: code.format(plain) });
  });

  /** Rule 48 — a voucher used, expired or cancelled is neither downloaded nor mailed again. */
  const downloadable = (v) => {
    live(v);
    if (!rules.isUsable(stateOf(v))) throw new Refusal('VOUCHER_NOT_USABLE');
    return v;
  };

  /** Rule 49 — « Renvoyer l’e-mail »: to the giver's address, or to the one the operator typed. */
  const resend = guarded(async (req, res) => {
    const v = downloadable(find(req));
    const body = isObject(req.body) ? req.body : {};
    if (body.email !== undefined && body.email !== null && (typeof body.email !== 'string' || (body.email.trim() && !EMAIL.test(body.email.trim())) || body.email.length > MAX_EMAIL)) throw new Refusal('EMAIL_INVALID');
    const typed = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;
    const out = await receipt.deliver(v, { actor: actorOf(req), idempotencyKey: receipt.manualKey(v.id), to: typed });
    if (out && out.sent === false) throw new Refusal('TEMPLATE_DISABLED');
    return res.json(detail(vouchers.find(v.id)));
  });

  const pdf = guarded(async (req, res) => {
    const v = downloadable(find(req));
    const buffer = await documents.voucherPdf(v);
    traceReveal(req, v, 'PDF');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${v.number}.pdf"`, 'Cache-Control': 'no-store' });
    return res.send(buffer);
  });

  const printOptionsOf = (req) => ({
    mode: req.query.mode, perSheet: req.query.perSheet, count: req.query.count, flip: req.query.flip,
  });
  const printInvalid = (res, error) => res.status(400).json({ error: error.message, code: error.code, field: error.field });

  /** Rule 27 — the layout of the print sheets of a voucher: the dialog's preview and the PDF's own layout. */
  const printLayout = guarded(async (req, res) => {
    downloadable(find(req));
    try {
      return res.json(documents.layoutOf(printOptionsOf(req)));
    } catch (error) {
      if (error && error.code === 'PRINT_INVALID') return printInvalid(res, error);
      throw error;
    }
  });

  /** Rules 22-27 — copies of a voucher on A4 sheets, two-sided or folded. */
  const printPdf = guarded(async (req, res) => {
    const v = downloadable(find(req));
    try {
      const buffer = await documents.voucherPrintPdf(v, printOptionsOf(req));
      traceReveal(req, v, 'Impression');
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${v.number}-impression.pdf"`, 'Cache-Control': 'no-store' });
      return res.send(buffer);
    } catch (error) {
      if (error && error.code === 'PRINT_INVALID') return printInvalid(res, error);
      throw error;
    }
  });

  // ── « Renvoyer » of the e-mail history (specs/emails/outside-stay-email-log.md rules 9-10): the owner of a kind sends it again to the same address, with the data as it stands ──

  const ownerRefusal = (message) => Object.assign(new Error(message), { refused: true });
  const wordsOf = (code) => ownerRefusal((REFUSALS[code] || [0, 'Renvoi impossible.'])[1]);
  const FROM_HISTORY = 'user:historique-des-emails';

  /** `voucher-receipt` (C and D): the voucher's mail and PDF again — refused for a voucher used, expired or cancelled (rule 48). */
  async function resendReceipt({ mailKey, to }) {
    const voucher = vouchers.find(Number(String(mailKey || '').replace('gift-voucher:', '')));
    if (!voucher) throw ownerRefusal('Le bon n’existe plus.');
    try {
      downloadable(voucher);
      const out = await receipt.deliver(voucher, { actor: FROM_HISTORY, idempotencyKey: receipt.manualKey(voucher.id), to: to && to !== voucher.email ? to : null });
      if (out && out.sent === false) throw new Refusal('TEMPLATE_DISABLED');
    } catch (error) {
      if (error instanceof Refusal || (error && ['NO_EMAIL', 'NO_SITE_ORIGIN', 'CODE_UNREADABLE'].includes(error.code))) throw wordsOf(error.code);
      throw error;
    }
  }

  /** `voucher-link` (E): the payment link of the order as it stands — refused once the voucher is paid or when the order is gone. */
  async function resendPaymentLink({ mailKey, to }) {
    const orderId = Number(String(mailKey || '').replace('gift-voucher-link:', ''));
    if (!Number.isInteger(orderId) || orderId < 1) throw ownerRefusal('La commande n’existe plus.');
    const validityMinutes = linkMinutesOf(orders.find(orderId));
    const started = await offerService.startPayment(orderId, { validityMinutes });
    if (!started.ok) throw ownerRefusal(started.code === 'VOUCHER_ORDER_NOT_FOUND' ? 'La commande n’existe plus.' : started.message);
    // Promo codes rule 13 — the order had nothing left to pay: the voucher was just issued, no link to send.
    if (started.free) throw ownerRefusal('Le bon est émis : il ne restait rien à payer.');
    try {
      await sendLink({
        orderId, email: to, language: started.language, url: started.url, label: started.label, termsUrl: termsUrlOfActivity(started.activity), clientLabel: started.clientLabel, validityMinutes,
      });
    } catch (error) {
      if (error instanceof Refusal && error.code !== 'MAIL_FAILED') throw wordsOf(error.code);
      throw error;
    }
  }

  // Rule 10 — a request whose link was mailed less than 48 h ago stays (an hour for the link of a direct « Nouveau bon »): the buyer may still pay it, and money on a deleted order would be a refund owed.
  const linkOpen = (o) => Boolean(o.linkSentAt) && now().getTime() - Date.parse(o.linkSentAt) < linkMinutesOf(o) * 60 * 1000;

  /** Payment-failure-fallback rule 10 — the buyers who asked for a payment link, oldest first, as the section of the « Bons cadeaux » page reads them. */
  const requests = guarded((req, res) => res.json({
    data: orders.listRequested().map((o) => ({
      id: o.id,
      requestedAt: o.paymentRequestedAt,
      buyer: String(o.senderName || '').trim(),
      recipient: `${o.recipientFirstName || ''} ${o.recipientLastName || ''}`.trim(),
      email: o.email,
      contentLabel: rules.contentsOf(o).title || 'Bon cadeau',
      amountCents: o.amountCents - (Number(o.discountCents) || 0),
      linkSentAt: o.linkSentAt || null,
      canDismiss: !linkOpen(o),
    })),
  }));

  /** Rule 10 — the payment link of a request, minted now and mailed to the buyer with `voucher_payment_link`; sent again on a second click. */
  const sendRequestLink = guarded(async (req, res) => {
    const id = idOf(req);
    const order = id ? orders.find(id) : null;
    if (!order || !order.paymentRequestedAt) throw new Refusal('VOUCHER_NOT_FOUND');
    const started = await offerService.startPayment(order.id, { validityMinutes: REQUEST_LINK_MINUTES });
    if (!started.ok) return answerSale(res, started);
    // A promo code covering the whole voucher issues it at once: nothing to pay, the request is settled.
    if (started.free) return res.json({ data: { issued: true } });
    await sendLink({
      orderId: order.id, email: order.email, language: started.language, url: started.url, label: started.label, termsUrl: termsUrlOfActivity(started.activity), clientLabel: started.clientLabel, validityMinutes: REQUEST_LINK_MINUTES,
    });
    orders.markLinkSent(order.id);
    return res.json({ data: { linkSentAt: orders.find(order.id).linkSentAt, canDismiss: false } });
  });

  /** Rule 10 — « Écarter »: the pending request is deleted (a held promo-code use goes back); refused once the voucher is paid. */
  const dismissRequest = guarded((req, res) => {
    const id = idOf(req);
    const order = id ? orders.find(id) : null;
    if (order && order.state === 'pending' && linkOpen(order)) throw new Refusal('PAYMENT_LINK_OPEN');
    if (!id || !orders.dismiss(id)) throw new Refusal('VOUCHER_NOT_FOUND');
    return res.status(204).end();
  });

  return {
    requests, sendRequestLink, dismissRequest, list, read, create, extend, cancel, releaseHold, remove, settleRefund, adjust, reveal, resend, pdf, printLayout, printPdf, resendReceipt, resendPaymentLink,
    issueInvoice, attachInvoice, invoicePdf, invoiceAppUrl, previewInvoiceMail, sendInvoiceMail,
  };
}

module.exports = { buildAdminController };
