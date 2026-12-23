/**
 * The public side of the online sale (specs/gift-vouchers/gift-vouchers.md rules 14-21, specs/gift-vouchers/gift-voucher-campaigns.md rules 16-19, 52, §4.3): the offer, its price, the order, its payment
 * and the voucher page. `available` is true only while a payment can be taken online (rule 2). It adds what only the site needs — the key guard of the router, the proof of work,
 * the per-visitor limits, the terms version — and leaves every rule of the sale to `offerService`, the path the back-office takes too. The voucher is issued by the core's
 * paid-link path (`orderPaid.js`), never by anything this controller reads from the browser. An order is reached by its id and its token only — a wrong token and an unknown
 * id answer the same 404.
 */

const rules = require('../voucherRules');
const { visitorHashOf } = require('../visitorHash');
const { statusOf, activityOfCampaign } = require('../offerService');
const { contentLines } = require('../contentsText');
const texts = require('../publicTextsEn');
const { campaignTitleKey } = require('../translationKeys');
const sdk = require('../../sdk');

const promoCodes = sdk.coreModule('promoCodes');

const MAX_RETURN_PATH = 200;
const ORDERS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
const DEAD_LINK = new Set(['expired', 'cancelled']);
const REQUEST_KEYS = Object.freeze(['slug', 'amountCents', 'extraMinutes', 'addOns', 'period', 'people']);

const STATUS = Object.freeze({
  CHALLENGE_INVALID: 403,
  VOUCHER_ORDER_NOT_FOUND: 404,
  VISUAL_NOT_FOUND: 404,
  LOGO_NOT_FOUND: 404,
  TOO_MANY_ORDERS: 429,
  VOUCHER_ALREADY_ISSUED: 409,
  PAYMENT_LINK_EXPIRED: 409,
  PAYMENT_NOT_FAILED: 409,
  TERMS_UNPUBLISHED: 409,
});

const MESSAGES = Object.freeze({
  BODY_INVALID: { fr: 'Demande invalide.', en: 'Invalid request.' },
  FIELD_INVALID: { fr: 'Un champ est invalide.', en: 'A field is invalid.' },
  CHALLENGE_INVALID: { fr: 'Vérification impossible, recommencer.', en: 'Verification failed, please try again.' },
  AMOUNT_INVALID: { fr: 'Montant invalide.', en: 'Invalid amount.' },
  VOUCHER_AMOUNT_OUT_OF_BOUNDS: { fr: 'Montant hors des bornes.', en: 'The amount is out of bounds.' },
  EMAIL_INVALID: { fr: 'Adresse e-mail invalide.', en: 'Invalid e-mail address.' },
  RECIPIENT_FIRST_NAME_REQUIRED: { fr: 'Le prénom du destinataire est demandé.', en: 'The recipient’s first name is required.' },
  RECIPIENT_LAST_NAME_REQUIRED: { fr: 'Le nom du destinataire est demandé.', en: 'The recipient’s last name is required.' },
  TERMS_NOT_ACCEPTED: { fr: 'Les conditions doivent être acceptées.', en: 'The terms must be accepted.' },
  TERMS_OUTDATED: { fr: 'Les conditions ont changé : relire et accepter la dernière version.', en: 'The terms have changed: please read and accept the latest version.' },
  TERMS_UNPUBLISHED: {
    fr: 'Ce bon ne peut pas encore être vendu : les conditions de l’activité ne sont pas encore publiées.',
    en: 'This voucher cannot be sold yet: the terms of the activity are not published yet.',
  },
  TOO_MANY_ORDERS: { fr: 'Trop de demandes. Nouvel essai possible plus tard.', en: 'Too many requests. Please try again later.' },
  ONLINE_SALE_UNAVAILABLE: { fr: 'La vente en ligne n’est pas disponible pour le moment.', en: 'Online sales are unavailable for now.' },
  VOUCHER_ORDER_NOT_FOUND: { fr: 'Bon introuvable.', en: 'Voucher not found.' },
  VOUCHER_ALREADY_ISSUED: { fr: 'Ce bon est déjà payé.', en: 'This voucher is already paid.' },
  PAYMENT_PENDING: { fr: 'Un paiement est en cours de confirmation.', en: 'A payment is being confirmed.' },
  PAYMENT_LINK_EXPIRED: { fr: 'Le lien de paiement a expiré. Aucun paiement n’a été pris.', en: 'The payment link has expired. No payment was taken.' },
  PAYMENT_NOT_FAILED: { fr: 'Le paiement de ce bon est encore possible.', en: 'This voucher can still be paid.' },
  PAYMENT_PROVIDER_ERROR: { fr: 'Le paiement n’a pas pu être préparé, réessayer.', en: 'The payment could not be prepared, please try again.' },
});

class Refusal extends Error {
  constructor(refusalCode, message = null, field = null, detail = {}) {
    super(refusalCode);
    this.code = refusalCode;
    this.detail = message;
    this.field = field;
    this.extra = detail;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function buildPublicOrdersController({
  offerService, terms, available, brand, respond, orders, vouchers, proof, pepper, ipOf, payments, siteOrigin,
  decrypt, documents, campaigns, siteVisual = null, cardBack = null, pageUrl = () => '', now = () => new Date(), onFreeIssued = () => {},
  names = (lang) => require('../../sdk').coreModule('translationResolver').forLang(lang),
}) {
  const langOf = (req) => {
    const stated = (req.body && req.body.language) || (req.query && req.query.lang) || (req.body && req.body.lang);
    return stated === 'en' ? 'en' : 'fr';
  };
  // The English catalogue is read only for an English answer (RR2-16): French pays nothing.
  // Rule 7 of specs/gift-vouchers/gift-voucher-titles-translated.md: a campaign is named by its English title when the catalogue has one, its French one otherwise.
  const titleOf = (req, resolver) => (campaignId, french) => (langOf(req) === 'en' ? resolver.label(campaignTitleKey(campaignId), french) : french);
  const localized = (data, req) => texts.localize(data, langOf(req), langOf(req) === 'en' ? { names: names('en') } : {});
  // A refusal of this controller has its sentence in both languages; one of the sale service (an offer closed, a price the engine refuses) carries its own, in French.
  const refuse = (req, res, refusalCode, headers = {}, detail = null, field = null, extra = {}) => {
    Object.entries(headers).forEach(([k, v]) => res.set(k, String(v)));
    const words = MESSAGES[refusalCode];
    return respond.fail(res, STATUS[refusalCode] || statusOf(refusalCode), refusalCode, words ? words[langOf(req)] : texts.messageOf({ code: refusalCode, message: detail }, langOf(req)), field ? [{ field, ...extra }] : undefined);
  };
  const guarded = (handler) => async (req, res) => {
    try {
      return await handler(req, res);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return refuse(req, res, error.code, {}, error.detail, error.field, error.extra);
    }
  };
  const requestOf = (body) => Object.fromEntries(REQUEST_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  // Promo codes rules 5-7 (SDK 2.78.0) — the optional `promoCode` of a price or an order: text only, judged by the sale service through the core module, in the page's language.
  const MAX_PROMO = 60;
  const promoOf = (req) => {
    const typed = req.body && typeof req.body.promoCode === 'string' ? req.body.promoCode.trim().slice(0, MAX_PROMO) : '';
    return typed ? { code: typed, visitor: req.visitor || {}, lang: langOf(req) } : null;
  };

  const idOf = (req) => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 ? n : null; };
  const orderOf = (req, token) => {
    const id = idOf(req);
    const order = id ? orders.findByToken(id, token) : null;
    if (!order) throw new Refusal('VOUCHER_ORDER_NOT_FOUND');
    return order;
  };
  const readCode = (voucher) => {
    const read = decrypt(voucher.codeEncrypted);
    return read.ok ? read.value : null;
  };

  const currentTerms = (activity) => terms.current(activity);

  /**
   * Rule 37 — the terms a buyer must accept: the current version of the campaign's activity. A bath cannot be sold before its terms are published; a lodging voucher with
   * no lodging terms published asks for none. → the current version, or null when nothing is owed.
   */
  function requireTerms(activity, versionId) {
    const current = currentTerms(activity);
    if (!current) {
      if (activity !== 'lodging') throw new Refusal('TERMS_UNPUBLISHED');
      return null;
    }
    const refusal = terms.requireAccepted({ activity, versionId });
    if (refusal) throw new Refusal(refusal, null, 'terms', refusal === 'TERMS_OUTDATED' ? { currentVersionId: current.id, currentVersion: current.version } : {});
    return current;
  }

  /** Each campaign carries the version of the terms its purchase accepts; one whose activity has none published is not offered (rule 37) — and its front (rule 62). */
  async function read(req, res) {
    const offer = await offerService.offer();
    const back = cardBack ? await cardBack.offer() : null;
    const titled = titleOf(req, langOf(req) === 'en' ? names('en') : null);
    const offered = offer.campaigns.map((c) => {
      const current = currentTerms(activityOfCampaign(c));
      const stored = campaigns.findBySlug(c.slug);
      const visual = siteVisual ? siteVisual.describe(stored) : null;
      return {
        ...c,
        title: stored ? titled(stored.id, c.title) : c.title,
        termsVersionId: current ? current.id : null,
        termsVersion: current ? current.version : null,
        visual,
        ...(back ? { back: cardBack.campaign(c, stored) } : {}),
      };
    }).filter((c) => c.kind === 'lodging' || c.termsVersionId !== null).map((c) => localized(c, req));
    const lodging = currentTerms('lodging');
    return respond.ok(res, {
      available: available(),
      brand: brand(),
      ...offer,
      campaigns: offered,
      ...(back ? { back } : {}),
      termsVersionId: lodging ? lodging.id : null,
      termsVersion: lodging ? lodging.version : null,
      // Promo codes rule 10 — the product kinds a code is active for: the form shows its « Code promo » field only while « voucher » is among them.
      promoCodeTargets: promoCodes.targets(),
    });
  }

  /**
   * Rule 9 — where a permanent link `/<base>/offrir/<slug>` leads: the purchase page, opened on the campaign. A campaign that is unknown, a one-shot or no longer on sale has no
   * target (404): the connector then sends the visitor to the purchase page itself.
   */
  function link(req, res) {
    const campaign = campaigns.findBySlug(String(req.params.slug || ''));
    const page = String(pageUrl() || '').replace(/#.*$/, '');
    if (!campaign || campaign.oneShot || campaign.state !== 'on_sale' || !page) return refuse(req, res, 'CAMPAIGN_UNKNOWN', {}, 'Offre inconnue.');
    return respond.ok(res, { target: `${page}#campagne=${encodeURIComponent(campaign.slug)}` });
  }

  /**
   * Rule 62 — the front a campaign sells, for the site's page. The asked version is the address: the one on sale is kept for a year, an older one is answered with today's
   * front and never kept, so a page read before the operator changed the picture still draws a card.
   */
  async function visual(req, res) {
    const answered = siteVisual ? await siteVisual.image(req.params.slug, req.query.v) : null;
    if (!answered) return refuse(req, res, 'VISUAL_NOT_FOUND', {}, 'Visuel introuvable.');
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': answered.current ? 'public, max-age=31536000, immutable' : 'no-store' });
    return res.send(answered.buffer);
  }

  /**
   * Rule 66 — the company's logo for the back drawn on the site, at an address that carries the hash of its bytes: the one asked for is kept for a year, a hash that is no longer
   * the logo's is answered with today's logo and never kept.
   */
  async function logo(req, res) {
    const answered = cardBack ? await cardBack.logo() : null;
    if (!answered) return refuse(req, res, 'LOGO_NOT_FOUND', {}, 'Logo introuvable.');
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': String(req.query.v) === answered.hash ? 'public, max-age=31536000, immutable' : 'no-store' });
    return res.send(answered.buffer);
  }

  /** Rule 17 — the price of what the giver composed: the engine's lines, the total incl. VAT and the VAT per rate. The page renders it and computes nothing. */
  const price = guarded((req, res) => {
    if (!isObject(req.body)) throw new Refusal('BODY_INVALID');
    const answered = offerService.price(requestOf(req.body), { promo: promoOf(req) });
    if (!answered.ok) throw new Refusal(answered.code, answered.message);
    // Rule 7 — the amount line of a lodging voucher is the campaign's title: named like the offer names it.
    const campaign = langOf(req) === 'en' && typeof req.body.slug === 'string' ? campaigns.findBySlug(req.body.slug) : null;
    const titled = campaign ? titleOf(req, names('en')) : null;
    const lines = titled ? answered.lines.map((l) => (l.kind === 'amount' ? { ...l, label: titled(campaign.id, l.label) } : l)) : answered.lines;
    return respond.ok(res, localized({
      lines,
      totalCents: answered.totalCents,
      extrasCents: answered.extrasCents,
      vat: answered.vat,
      // Promo codes rule 13 — the face value stays `totalCents`; what the giver pays is `dueCents`, the code's line is `promo`, a refused code `promoRefusal`.
      ...(answered.promo || answered.promoRefusal ? { discountCents: answered.discountCents, dueCents: answered.dueCents } : {}),
      ...(answered.promo ? { promo: answered.promo } : {}),
      ...(answered.promoRefusal ? { promoRefusal: answered.promoRefusal } : {}),
    }, req));
  });

  const create = guarded((req, res) => {
    if (!isObject(req.body)) throw new Refusal('BODY_INVALID');
    const body = req.body;
    if (!proof(req).ok) throw new Refusal('CHALLENGE_INVALID');
    const visitorHash = visitorHashOf(pepper(), ipOf(req));
    if (orders.countSince(visitorHash, HOUR_MS) >= ORDERS_PER_HOUR) return refuse(req, res, 'TOO_MANY_ORDERS', { 'Retry-After': HOUR_MS / 1000 });
    const parties = offerService.partiesOf(body, { emailRequired: true, legacyName: true, billing: true });
    if (!parties.ok && parties.code === 'BILLING_INVALID') return respond.fail(res, 400, parties.code, parties.message[langOf(req)], [{ field: parties.field }]);
    if (!parties.ok) throw new Refusal(parties.code, null, parties.field);
    const found = offerService.activityOf(requestOf(body));
    if (!found.ok) throw new Refusal(found.code, found.message);
    const current = requireTerms(found.activity, body.termsVersionId);
    const visitor = req.visitor || {};
    const created = offerService.createOrder({
      request: requestOf(body),
      parties: parties.value,
      source: 'site',
      visitorHash,
      promo: promoOf(req),
      afterInsert: (order) => {
        if (!current) return;
        terms.accept({
          activity: found.activity,
          versionId: current.id,
          subjectType: 'voucherOrder',
          subjectRef: order.id,
          channel: 'site',
          ip: visitor.ip || null,
          userAgent: visitor.userAgent || null,
          pluginVersion: visitor.pluginVersion || null,
        });
      },
    });
    if (!created.ok) throw new Refusal(created.code, created.message, created.field);
    const { order } = created;
    // Promo codes rule 13 — a voucher a code made free is already issued: nothing to pay, the page goes straight to the voucher.
    if (created.issued) onFreeIssued(created.issued.voucherId);
    return respond.ok(res, {
      orderId: order.id,
      token: order.token,
      ...(created.price.discountCents ? { discountCents: created.price.discountCents, dueCents: created.price.dueCents } : {}),
      ...(created.issued ? { free: true } : {}),
    }, 201);
  });

  /** The page the visitor left, back with the order's id and token: same site, a path only (never an address of the request's own). */
  function returnUrlOf(order, token, returnPath) {
    const origin = siteOrigin();
    if (!origin || typeof returnPath !== 'string') return null;
    const path = returnPath.trim().replace(/#.*$/, '');
    if (!path.startsWith('/') || path.startsWith('//') || path.length > MAX_RETURN_PATH || /[\s\\]/.test(path)) return null;
    return `${origin}${path}${path.includes('?') ? '&' : '?'}gf_voucher=${order.id}&gf_token=${encodeURIComponent(token)}`;
  }

  const pay = guarded(async (req, res) => {
    const body = isObject(req.body) ? req.body : {};
    const order = orderOf(req, body.token);
    if (!available()) throw new Refusal('ONLINE_SALE_UNAVAILABLE');
    if (order.state === 'issued') throw new Refusal('VOUCHER_ALREADY_ISSUED');
    if (order.linkId) {
      const known = await payments.refreshLink(order.linkId);
      if (DEAD_LINK.has(known)) throw new Refusal('PAYMENT_LINK_EXPIRED');
      if (known === 'paid') throw new Refusal('PAYMENT_PENDING');
    }
    const started = await offerService.startPayment(order.id, { returnUrl: returnUrlOf(order, body.token, body.returnPath) });
    if (!started.ok) throw new Refusal(started.code, started.message);
    if (started.free) {
      onFreeIssued(started.issued.voucherId);
      throw new Refusal('VOUCHER_ALREADY_ISSUED');
    }
    return respond.ok(res, { paymentUrl: started.url });
  });

  /** Payment-failure-fallback rules 7-8 — « Envoyer ma demande »: the order is marked requested (idempotent) and the owner told; refused once the order is paid. */
  const request = guarded(async (req, res) => {
    const order = orderOf(req, isObject(req.body) ? req.body.token : null);
    // Rule 6 — only after a payment that failed: a link opened at the bank, now dead. An order never sent to the bank cannot mail anyone.
    if (order.state === 'pending' && !order.paymentRequestedAt) {
      const linkStatus = order.linkId ? await payments.refreshLink(order.linkId) : null;
      if (!DEAD_LINK.has(linkStatus)) throw new Refusal('PAYMENT_NOT_FAILED');
    }
    const answered = await offerService.requestPayment(order.id);
    if (!answered.ok) throw new Refusal(answered.code, answered.message);
    return respond.ok(res, { requested: true });
  });

  /** Rule 66 — the back of an issued voucher, with its real QR code; nothing when the company has no website to link to. */
  async function backOf(voucher, plain) {
    const back = await cardBack.voucher({ ...voucher, code: plain }, plain);
    if (!back) return {};
    const frozen = rules.parseJson(voucher.visualVersions, null);
    return { back: { ...back, front: Boolean(frozen && frozen.voucher) } };
  }

  /**
   * Rule 20 — the order's state and, once the bank confirmed, the voucher. Reading it asks the bank again while it is pending; a link that
   * lapsed unpaid (rule 16, one hour) answers `link-expired`, and a payment confirmed after that still issues the voucher (rule 45).
   */
  const status = guarded(async (req, res) => {
    let order = orderOf(req, req.query.token);
    let linkStatus = null;
    if (order.state === 'pending' && order.linkId) {
      linkStatus = await payments.refreshLink(order.linkId);
      order = orders.find(order.id);
    }
    res.set('Cache-Control', 'no-store');
    const voucher = vouchers.findByOrderId(order.id);
    if (!voucher) return respond.ok(res, { state: DEAD_LINK.has(linkStatus) ? 'link-expired' : 'pending' });
    const state = rules.stateOf({ voucher, balanceCents: voucher.balanceCents, today: rules.parisDate(now()) });
    const plain = state === 'cancelled' ? null : readCode(voucher);
    // specs/gift-vouchers/gift-voucher-campaigns.md rule 21 — a composed voucher is drawn by what it holds, never by its amount.
    const campaign = voucher.campaignId && campaigns ? campaigns.find(voucher.campaignId) : null;
    return respond.ok(res, {
      state,
      voucher: {
        number: voucher.number,
        kind: rules.contentsOf(voucher).kind,
        title: campaign ? titleOf(req, langOf(req) === 'en' ? names('en') : null)(campaign.id, campaign.title) : null,
        contentLines: contentLines(voucher),
        brand: brand(),
        amountCents: voucher.amountCents,
        ...(Number(voucher.discountCents) > 0 ? { paidCents: rules.paidCentsOf(voucher) } : {}),
        balanceCents: voucher.balanceCents,
        expiresOn: voucher.expiresOn,
        recipientName: voucher.recipientName,
        senderName: voucher.senderName,
        message: voucher.message,
        code: plain,
        ...(plain && cardBack ? await backOf(voucher, plain) : {}),
      },
    });
  });

  /**
   * Rule 66 — the front frozen on the voucher when it was issued (what the PDF prints), as the web picture of rule 62; by order id and token like the PDF, never kept. 404 when the voucher
   * has none or its file is gone: the card then draws the plain front, as the PDF does.
   */
  const front = guarded(async (req, res) => {
    const order = orderOf(req, req.query.token);
    const voucher = vouchers.findByOrderId(order.id);
    const frozen = voucher ? rules.parseJson(voucher.visualVersions, null) : null;
    const bytes = frozen && frozen.voucher ? documents.frontOf(frozen.voucher) : null;
    let picture = null;
    try {
      picture = bytes && siteVisual ? await siteVisual.webPicture(bytes) : null;
    } catch {
      picture = null;
    }
    if (!picture) throw new Refusal('VISUAL_NOT_FOUND', 'Visuel introuvable.');
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
    return res.send(picture);
  });

  const pdf = guarded(async (req, res) => {
    const order = orderOf(req, req.query.token);
    const voucher = vouchers.findByOrderId(order.id);
    const usable = voucher && rules.isUsable(rules.stateOf({ voucher, balanceCents: voucher.balanceCents, today: rules.parisDate(now()) }));
    if (!usable || !readCode(voucher)) throw new Refusal('VOUCHER_ORDER_NOT_FOUND');
    let buffer;
    try {
      buffer = await documents.voucherPdf(voucher);
    } catch (error) {
      if (error.code === 'NO_SITE_ORIGIN') throw new Refusal('VOUCHER_ORDER_NOT_FOUND');
      throw error;
    }
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${voucher.number}.pdf"`, 'Cache-Control': 'no-store' });
    return res.send(buffer);
  });

  return {
    read, price, link, visual, logo, create, pay, request, status, front, pdf,
  };
}

module.exports = { buildPublicOrdersController, ORDERS_PER_HOUR };
