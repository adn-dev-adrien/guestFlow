/**
 * The mini SAS of an outside visit — HTTP handlers (specs/sas/outside-booking-sas.md §4.3, rules 1-34, 39-42).
 *
 *   GET    /:id/visit                              the visit payload
 *   GET    /:id/visit/articles?q=                  « Autre article »: the articles sellable with no stay, filtered by `q`
 *   POST   /:id/visit/quote                        the payload of a draft, nothing written; with `payment`, `invoiceable` judges its commit (loop t2 B2-7)
 *   POST   /:id/visit                              « Valider l'arrivée » / « Enregistrer », then the invoice when asked (its failure never undoes the commit)
 *   POST   /:id/visit/payment                      a payment on the reste
 *   GET    /:id/departure                          the departure SAS's payload (rules 39-40)
 *   POST   /:id/departure/quote                    the same for a draft `{ options, missing }`, nothing written
 *   POST   /:id/departure                          « Valider et terminer » of the departure SAS: end-of-session lines, payment, `departedAt`
 *   PATCH  /:id/visit/lines/:lineId                « Offrir » / « Retirer » a stored line
 *   POST   /:id/visit/lines/:lineId/not-taken      an element paid in advance that the client did not take (rules 15, 36 of the campaigns spec)
 *   GET    /:id/fiche                               the whole fiche of the booking (rule 53 of the campaigns spec), the administrator's
 *   POST   /:id/no-show                            « Client absent » (admin)
 *   POST   /:id/visit/payment-link                 « Envoyer un lien » for the reste
 *   DELETE /:id/visit/payment-link/:linkId         « Retirer le lien »
 *   POST   /:id/visit/payment-link/:linkId/email   « Envoyer par e-mail », on the click only
 *
 * Roles (rule 7, amended by specs/resources/outside-booking-fiche-page.md rule 15): an administrator opens, commits and reopens on any day; a reception user works inside the day
 * window of the stay SAS only, cannot reopen a done visit (403 `SAS_LOCKED`) and never touches a paid line or a refund (403 `ADMIN_ONLY`). The window is the core's SAS clock.
 */

const sdk = require('../sdk');

const { isReceptionOnly } = sdk.coreModule('roles');
const { sasLockMessage } = require('./arrivalSas');
const departureSas = require('./departureSas');
const sessionAdjust = require('./sessionAdjust');

const ONLINE_CHECK_TIMEOUT_MS = 5000;
const ADMIN_ONLY = 'Remboursement : réservé à l’administrateur.';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LINK_REFUSALS = Object.freeze({
  PROVIDER_NOT_READY: 'Aucun moyen de paiement en ligne n’est connecté.',
  NOTHING_DUE: 'Rien à encaisser.',
  NO_EMAIL: 'Adresse e-mail requise.',
});

function createVisitController({
  bookings, visits, invoicing, fiche = null, bookingPayload = (booking) => booking,
  refreshLink = (linkId, options) => sdk.core.payments.refreshBasketLink(linkId, options),
}) {
  const fail = (res, result) => res.status(result.status).json({
    error: result.error, ...(result.code ? { code: result.code } : {}), ...(result.reason ? { reason: result.reason } : {}), ...(result.refusals ? { refusals: result.refusals } : {}), ...(result.field ? { field: result.field } : {}),
    ...(result.refundCents ? { refundCents: result.refundCents } : {}),
  });
  const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const actorOf = (req) => (req.user && (req.user.email || req.user.username || req.user.id)) || null;

  // The booking of the visit, or the refusal that applies to every visit route (rules 1, 24, 27).
  function bookingOf(req) {
    const row = bookings().rawById(req.params.id);
    if (!row) return { refusal: { status: 404, code: 'BOOKING_NOT_FOUND', error: 'Réservation non trouvée' } };
    if (row.reservationId) return { refusal: { status: 409, code: 'BOOKING_HAS_STAY', error: 'Cette séance appartient à un séjour : son sas d’arrivée est celui du séjour.' } };
    return { row };
  }

  // Rules 5, 7, 24, 27 — may this user write on the visit now? The administrator writes on any day (specs/resources/outside-booking-fiche-page.md rule 15); the
  // reception is bound to the stay SAS's window and cannot reopen a done visit: `403 SAS_LOCKED` with the reason, as the stay's SAS answers.
  // `adminAnyDay`: a gesture that only reduces what the visit exposes (withdrawing its link) is the administrator's on any day, a no-show or an invoiced visit aside (end-review V-8).
  // `markOnly` (rule 39, review 2026-12-01): the departure mark alone — nothing sold, nothing paid — is allowed on an invoiced visit, so `departureDue` can be cleared.
  function writeRefusal(row, req, side = 'arrival', { markOnly = false } = {}) {
    if (row.noShowAt) return { status: 409, code: 'BOOKING_NO_SHOW', error: 'Client absent : la visite est close.' };
    if (row.qontoInvoiceId && !row.invoiceCancelledAt && !(markOnly && side === 'departure')) return { status: 409, code: 'BOOKING_INVOICED', error: 'Facturée : nouvelle vente séparée.' };
    if (!isReceptionOnly(req.user)) return null;
    const reason = side === 'departure' ? visits().departureLockOf(row) : visits().lockOf(row);
    if (reason) return { status: 403, code: 'SAS_LOCKED', error: side === 'departure' ? departureSas.departureLockMessage(reason) : sasLockMessage(reason), reason };
    return null;
  }

  // What this caller may do on the visit now, so the screen shows it read-only instead of guessing the rules of rules 5, 7, 24, 27: `{ writable, reason, reception }`.
  // `withdrawLink` (loop t1 AV-7): the administrator withdraws an open link on any day, the reception inside the day window (V-8).
  const accessOf = (row, req, side = 'arrival') => {
    const refused = writeRefusal(row, req, side);
    return {
      writable: !refused, reason: refused ? refused.error : null, reception: isReceptionOnly(req.user), withdrawLink: !refused,
      ...(side === 'departure' ? { departureMark: !writeRefusal(row, req, side, { markOnly: true }) } : {}),
    };
  };

  // Loop t1 AV-5, AV-6 (reception-role-checkin-only rule 12bis) — the reception sees whether an address is known, never the address, and never the name a
  // typed address matched.
  const forCaller = (body, req) => {
    // Rule 24 (reading of 2026-11-15, loop t1 AV-8) — an invoiced visit offers « Nouvelle vente » on the same client: `newSale.client` seeds the counter's dialog.
    const invoiced = Boolean(body.invoice && !body.invoice.cancelled);
    if (!isReceptionOnly(req.user)) {
      return {
        ...body, invoiceable: invoicing ? invoicing().invoiceability(body.booking.id) : null, newSale: invoiced && body.document ? { client: body.document.client } : null,
      };
    }
    const link = body.paymentLink ? { ...body.paymentLink, hasEmail: Boolean(body.paymentLink.email), email: null } : body.paymentLink;
    const client = body.document && body.document.client;
    const hidden = client && client.kind === 'match' ? { kind: 'match' } : client;
    return { ...body, paymentLink: link, document: body.document ? { ...body.document, client: hidden } : body.document, invoiceable: null, newSale: null };
  };

  const sendView = (res, row, req, extra = {}) => {
    const current = bookings().rawById(row.id);
    const out = visits().view(current, { reception: isReceptionOnly(req.user) });
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return res.json({ visit: { ...forCaller(out.body, req), access: accessOf(current, req) }, ...extra });
  };

  // Rule 32 of the fiche spec — a visit still owing, with an open link, asks the provider for that link now (the call the poll makes, for this visit only) so
  // a payment made minutes ago is recorded before the SAS answers. A paid visit asks nothing; a provider that fails or stays silent never blocks the SAS.
  async function checkedOnline(row, first) {
    const open = first.body.paymentLink && first.body.paymentLink.open;
    if (!open || !(first.body.totals && first.body.totals.remainingCents > 0)) return { checked: false, found: false, failed: false };
    try {
      const status = await refreshLink(open.id, { strict: true, timeoutMs: ONLINE_CHECK_TIMEOUT_MS });
      return { checked: true, found: status === 'paid', failed: false };
    } catch {
      return { checked: true, found: false, failed: true };
    }
  }

  async function getVisit(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const reception = { reception: isReceptionOnly(req.user) };
    let out = visits().view(row, reception);
    if (out.status !== 200) return res.status(out.status).json(out.body);
    const onlineCheck = await checkedOnline(row, out);
    if (onlineCheck.found) out = visits().view(bookings().rawById(row.id), reception);
    return res.status(out.status).json(out.status === 200 ? { ...forCaller(out.body, req), access: accessOf(bookings().rawById(row.id), req), onlineCheck } : out.body);
  }

  // The quote body's shape, judged before the model (§4.3): extras a list of objects, flags booleans.
  function draftRefusal(body) {
    if (body.extras !== undefined && (!Array.isArray(body.extras) || body.extras.some((extra) => !isPlainObject(extra)))) return 'Articles invalides.';
    if (body.sessionOffered !== undefined && typeof body.sessionOffered !== 'boolean') return 'Offrir : oui ou non.';
    if (body.customer !== undefined && body.customer !== null && !isPlainObject(body.customer)) return 'Client invalide.';
    if (body.deferComplementToEnd !== undefined && typeof body.deferComplementToEnd !== 'boolean') return 'Report en fin de séance : oui ou non.';
    return null;
  }

  // Rule 11 — « Autre article »: the articles sellable with no stay, grouped by category, filtered by what is typed. Door information only (label, unit price).
  function articles(req, res) {
    const { refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const suggested = sdk.coreModule('suggestedArticles');
    // `groups`: the answer as the « Autre article » list shows it, grouped by the server (end review R3-7).
    return res.json({ articles: suggested.catalogue({ customerContext: 'external', q }), groups: suggested.catalogueGroups({ customerContext: 'external', q }) });
  }

  function quote(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    const shape = draftRefusal(body);
    if (shape) return res.status(400).json({ error: shape, code: 'INVALID_PAYLOAD' });
    if (body.payment !== undefined && body.payment !== null && !isPlainObject(body.payment)) return res.status(400).json({ error: 'Paiement invalide.', code: 'INVALID_PAYLOAD' });
    const out = visits().view(row, { reception: isReceptionOnly(req.user), draft: body });
    if (out.status !== 200) return res.status(out.status).json(out.body);
    const shown = forCaller(out.body, req);
    // Loop t2 B2-7 (rule 54) — with a payment typed, `invoiceable` answers for the commit of this draft: « Créer la facture dans Qonto » is the server's.
    if (body.payment && invoicing && !isReceptionOnly(req.user)) shown.invoiceable = invoicing().draftInvoiceability({ id: row.id, draft: body, payment: body.payment });
    return res.json({ ...shown, access: accessOf(row, req) });
  }

  async function commit(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    const shape = draftRefusal(body);
    if (shape) return res.status(400).json({ error: shape, code: 'INVALID_PAYLOAD' });
    if (body.payment !== undefined && body.payment !== null && !isPlainObject(body.payment)) return res.status(400).json({ error: 'Paiement invalide.', code: 'INVALID_PAYLOAD' });
    // Invoicing rule 45 — the invoice is the operator's explicit choice: anything but a boolean is refused before the arrival.
    if (body.invoice !== undefined && typeof body.invoice !== 'boolean') return res.status(400).json({ error: 'Facture : oui ou non.', code: 'INVALID_PAYLOAD' });
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    // Loop t1 AV-3 (reception rule 17) — the invoice and its billing address are the administrator's.
    if (isReceptionOnly(req.user) && (body.invoice === true || body.billing !== undefined)) return res.status(403).json({ error: 'Facture : réservée à l’administrateur.', code: 'ADMIN_ONLY' });
    // Loop t1 AV-4 (rule 21) — the billing address is written with the commit, in its transaction: a refused commit (a stale version) writes neither.
    const result = visits().inTransaction((stop) => {
      if (body.billing !== undefined) {
        const stored = bookings().recordArrivalBilling(row.id, body.billing);
        if (stored && stored.error) stop(stored);
      }
      const committed = visits().commit(row, body, { actor: actorOf(req) });
      if (committed && committed.error) stop(committed);
      return committed;
    });
    if (result && result.error) return fail(res, result);
    let invoice = null;
    if (body.invoice === true) {
      const issued = await invoicing().issue(row.id);
      invoice = issued.error ? { ok: false, code: issued.code || null, error: issued.error } : { ok: true, number: issued.invoice.number };
    }
    return sendView(res, row, req, { invoice });
  }

  function pay(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const result = visits().pay(row, body, { actor: actorOf(req) });
    if (result.error) return fail(res, result);
    return sendView(res, row, req);
  }

  function patchLine(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    if (body.offered !== undefined && typeof body.offered !== 'boolean') return res.status(400).json({ error: 'Offrir : oui ou non.', code: 'INVALID_PAYLOAD' });
    if (body.remove !== undefined && body.remove !== true) return res.status(400).json({ error: 'Retirer : oui seulement.', code: 'INVALID_PAYLOAD' });
    if (body.offered === undefined && body.remove === undefined) return res.status(400).json({ error: 'Offrir ou retirer.', code: 'INVALID_PAYLOAD' });
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    // Rule 7 — a paid line and anything that owes a refund is the administrator's.
    if (isReceptionOnly(req.user) && (body.confirmRefund === true || visits().linePaid(row, req.params.lineId))) {
      return res.status(403).json({ error: ADMIN_ONLY, code: 'ADMIN_ONLY' });
    }
    const result = visits().patchLine(row, req.params.lineId, body);
    if (result.error) return fail(res, result);
    return sendView(res, row, req);
  }

  // Rules 15, 36 — « non pris »: a record, never a refund; the line is the visit's, the instrument that paid it is told through the core.
  function notTaken(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const result = visits().notTaken(row, req.params.lineId, { actor: actorOf(req) });
    if (result.error) return fail(res, result);
    return sendView(res, row, req);
  }

  // Rule 53 — money, contact and journal of one booking: the administrator's. The reception never reaches the route (it is outside its list).
  function getFiche(req, res) {
    const row = bookings().rawById(req.params.id);
    if (!row) return fail(res, { status: 404, code: 'BOOKING_NOT_FOUND', error: 'Réservation non trouvée' });
    return res.json({ fiche: fiche().pageOf(row, { booking: bookingPayload(bookings().findById(row.id), req) }) });
  }

  // Rule 26 — GET /proposed-options?resourceId=N: the « Options proposées » of a resource, for the fiche of a booking not yet created.
  function proposedOptions(req, res) {
    const resourceId = Number(req.query.resourceId);
    if (!Number.isInteger(resourceId) || resourceId <= 0) return fail(res, { status: 400, code: 'RESOURCE_REQUIRED', error: 'Ressource requise.' });
    return res.json({ options: fiche().proposedOptionsOf(resourceId) });
  }

  const sendFiche = (res, row, req) => {
    const current = bookings().rawById(row.id);
    return res.json({ fiche: fiche().pageOf(current, { booking: bookingPayload(bookings().findById(row.id), req) }) });
  };

  const MAX_OPTION_QUANTITY = 99;
  const MAX_MISSING_QUANTITY = 99;
  // Rule 26-27 — the body of the fiche's sale write, judged before the model: options `{ articleRef, quantity, offered }` once each, the typed prices, the confirmation of a refund.
  function saleBodyRefusal(body) {
    if (body.options !== undefined) {
      if (!Array.isArray(body.options) || body.options.some((option) => !isPlainObject(option))) return 'Options invalides.';
      const refs = body.options.map((option) => option.articleRef);
      if (refs.some((ref) => typeof ref !== 'string' || !ref) || new Set(refs).size !== refs.length) return 'Options invalides.';
      if (body.options.some((option) => !Number.isInteger(option.quantity) || option.quantity < 0 || option.quantity > MAX_OPTION_QUANTITY)) return `Quantité : 0 à ${MAX_OPTION_QUANTITY}.`;
      if (body.options.some((option) => option.offered !== undefined && typeof option.offered !== 'boolean')) return 'Offrir : oui ou non.';
    }
    if (body.session !== undefined && !isPlainObject(body.session)) return 'Prix de la séance invalide.';
    const typed = sessionAdjust.validate({ ...(body.session || {}), ledger: body.ledger });
    if (typed) return typed.error;
    if (body.confirmRefund !== undefined && typeof body.confirmRefund !== 'boolean') return 'Remboursement : oui ou non.';
    if (body.deferComplementToEnd !== undefined && typeof body.deferComplementToEnd !== 'boolean') return 'Report en fin de séance : oui ou non.';
    return null;
  }

  // Rules 26-27 — PUT /:id/visit/sale: the options and the typed prices of the fiche, written together; the administrator's, as the fiche is.
  function writeSale(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'Fiche : réservée à l’administrateur.', code: 'ADMIN_ONLY' });
    const body = isPlainObject(req.body) ? req.body : {};
    const shape = saleBodyRefusal(body);
    if (shape) return res.status(400).json({ error: shape, code: 'INVALID_PAYLOAD' });
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const options = Array.isArray(body.options) ? body.options.map((option) => ({ articleRef: option.articleRef, quantity: option.quantity, offered: option.offered === true })) : undefined;
    const result = visits().writeSale(row, { ...body, options }, { actor: actorOf(req) });
    if (result.error) return fail(res, result);
    return sendFiche(res, row, req);
  }

  // Rule 27, « Modifier » — PATCH /:id/visit/payment/:paymentId `{ tenders, shortfall?, paidAt?, version? }`.
  function amendPayment(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    if (isReceptionOnly(req.user)) return res.status(403).json({ error: ADMIN_ONLY, code: 'ADMIN_ONLY' });
    const body = isPlainObject(req.body) ? req.body : {};
    if (!Array.isArray(body.tenders)) return res.status(400).json({ error: 'Moyens de paiement invalides.', code: 'INVALID_PAYLOAD' });
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const result = visits().amendPayment(row, req.params.paymentId, body, { actor: actorOf(req) });
    if (result.error) return fail(res, result);
    return sendFiche(res, row, req);
  }

  // Rule 39 — the body of a departure draft or commit, judged before the model: options `{ articleRef, quantity, offered? }`, missing items `{ itemId, quantity }` once each, a payment object.
  function departureBodyRefusal(body) {
    if (body.options !== undefined && (!Array.isArray(body.options) || body.options.some((option) => !isPlainObject(option) || typeof option.articleRef !== 'string'))) return 'Options invalides.';
    if (body.missing !== undefined) {
      if (!Array.isArray(body.missing) || body.missing.some((item) => !isPlainObject(item) || !Number.isInteger(item.itemId))) return 'Éléments manquants invalides.';
      if (new Set(body.missing.map((item) => item.itemId)).size !== body.missing.length) return 'Éléments manquants invalides.';
      if (body.missing.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_MISSING_QUANTITY)) return `Quantité : 1 à ${MAX_MISSING_QUANTITY}.`;
    }
    if (body.payment !== undefined && body.payment !== null && !isPlainObject(body.payment)) return 'Paiement invalide.';
    if (body.stamp !== undefined && typeof body.stamp !== 'boolean') return 'Départ invalide.';
    return null;
  }

  const sendDeparture = (res, row, req) => {
    const current = bookings().rawById(row.id);
    const out = visits().departureView(current, { reception: isReceptionOnly(req.user) });
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return res.json({ departure: { ...forCaller(out.body, req), access: accessOf(current, req, 'departure') } });
  };

  function getDeparture(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    return sendDeparture(res, row, req);
  }

  function departureQuote(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    const shape = departureBodyRefusal(body);
    if (shape) return res.status(400).json({ error: shape, code: 'INVALID_PAYLOAD' });
    const out = visits().departureView(row, { reception: isReceptionOnly(req.user), draft: body });
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return res.json({ departure: { ...forCaller(out.body, req), access: accessOf(row, req, 'departure') } });
  }

  function commitDeparture(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    const shape = departureBodyRefusal(body);
    if (shape) return res.status(400).json({ error: shape, code: 'INVALID_PAYLOAD' });
    const writes = (Array.isArray(body.options) && body.options.length > 0) || (Array.isArray(body.missing) && body.missing.length > 0) || Boolean(body.payment) || body.stamp === false;
    const closed = writeRefusal(row, req, 'departure', { markOnly: !writes });
    if (closed) return fail(res, closed);
    const result = visits().commitDeparture(row, body, { actor: actorOf(req) });
    if (result.error) return fail(res, result);
    return sendDeparture(res, row, req);
  }

  async function noShow(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'Client absent : réservé à l’administrateur.', code: 'ADMIN_ONLY' });
    const result = await visits().noShow(row);
    if (result.error) return fail(res, result);
    // Loop t2 UI2-6 — the booking as the other routes answer it, `actions` included: the screen reads what is still offered without a second request.
    return res.json({ booking: bookingPayload(bookings().findById(row.id), req) });
  }

  // Rules 39-40 — the link is minted on the document of the visit (born here when it has none); its amount is SETTLEMENT's reste, never the request's.
  async function mintLink(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const body = isPlainObject(req.body) ? req.body : {};
    if (body.email !== undefined && body.email !== null && typeof body.email !== 'string') return res.status(400).json({ error: 'Adresse e-mail invalide.', code: 'EMAIL_INVALID' });
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const typed = typeof body.email === 'string' ? body.email.trim() : '';
    if (typed && !EMAIL.test(typed)) return res.status(400).json({ error: 'Adresse e-mail invalide.', code: 'EMAIL_INVALID' });
    // Refused before anything is written: the reasons the link block already shows (rule 39). A view that cannot be read is answered as such,
    // never as a 500 (end review R3-16).
    const viewed = visits().view(row, { reception: isReceptionOnly(req.user) });
    if (viewed.status !== 200) return res.status(viewed.status).json(viewed.body);
    const block = viewed.body.paymentLink || { reason: 'NOTHING_DUE' };
    const reason = block.reason === 'NO_EMAIL' && typed ? null : block.reason;
    if (reason) return res.status(409).json({ error: LINK_REFUSALS[reason], code: reason });
    const saleId = visits().inTransaction((stop) => visits().ensureDocument(row, { actor: actorOf(req), stop, draft: { customer: { email: body.email || undefined } } }));
    if (saleId && saleId.error) return fail(res, saleId);
    if (!saleId) return res.status(409).json({ error: 'Rien à encaisser.', code: 'NOTHING_DUE' });
    const minted = await sdk.coreModule('standaloneSaleLinks').mint(saleId, { email: body.email || null });
    if (minted.status !== 200) return res.status(minted.status).json(minted.body);
    return sendView(res, row, req, { link: minted.link });
  }

  // Rules 7, 39 (end review R3-1) — withdrawing or e-mailing a link is a write of the visit: the reception inside the day window only, nobody on
  // a no-show or an invoiced visit. Withdrawing only reduces exposure: the administrator may do it on any day, a link minted on the day (it lives
  // 36 h) included (V-8).
  async function withdrawLink(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const saleId = visits().saleIdOf(row);
    if (!saleId) return res.status(404).json({ error: 'Lien introuvable.', code: 'LINK_NOT_FOUND' });
    const out = await sdk.coreModule('standaloneSaleLinks').withdraw(saleId, Number(req.params.linkId));
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return sendView(res, row, req);
  }

  // Rule 42 — the one e-mail of the visit, on this click only.
  async function emailLink(req, res) {
    const { row, refusal } = bookingOf(req);
    if (refusal) return fail(res, refusal);
    const closed = writeRefusal(row, req);
    if (closed) return fail(res, closed);
    const saleId = visits().saleIdOf(row);
    if (!saleId) return res.status(404).json({ error: 'Lien introuvable.', code: 'LINK_NOT_FOUND' });
    const out = await sdk.coreModule('standaloneSaleLinks').emailLink(saleId, Number(req.params.linkId));
    if (out.status !== 200) return res.status(out.status).json(out.body);
    // Loop t1 AV-5 — the reception is told the e-mail left, never to which address.
    return res.json({ sent: out.sent, recipientEmail: isReceptionOnly(req.user) ? null : out.recipientEmail });
  }

  return {
    getVisit, getDeparture, departureQuote, commitDeparture, articles, quote, commit, pay, patchLine, notTaken, getFiche, proposedOptions, noShow, mintLink, withdrawLink, emailLink, writeSale, amendPayment,
  };
}

module.exports = { createVisitController };
