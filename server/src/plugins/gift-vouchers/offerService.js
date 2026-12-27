/**
 * The one path of the sale (specs/gift-vouchers/gift-voucher-campaigns.md rule 52): what is on offer, what it costs, the order, the payment link and the issue. The public controllers
 * (the site key, the proof of work, the per-visitor limits) and the admin controllers (the session, the « Payé » / « Offert » / « Envoyer un lien » outcomes) are thin
 * wrappers over it; neither re-implements a rule, so a voucher composed at the counter and one bought on the site are the same thing.
 *
 *   offer({ withOmitted })              → { campaigns, … } the campaigns on sale, each with its contents, add-ons and extra time (a campaign the engine cannot price is left
 *                                         out, rule 6; `omitted` lists them with their reason for the operator). The lodging campaign's bounds and ideas also sit at the top
 *                                         level, where the site's block has always read them. Each add-on carries `unitLabel`, `linear` and `prices: [{ qty, cents }]`, the extra time
 *                                         `prices: [{ minutes, cents }]`, each priced by the engine like the price request would (rule 64); `extrasCents` of a price is the extra-time and add-on lines' sum.
 *   price(request)                      → { ok: true, kind, title, contents, lines, totalCents, extrasCents, vat } | { ok: false, code, message }
 *   createOrder({ request, parties, … }) → { ok: true, order: { id, token }, price } | refusal — priced by the engine now, contents frozen on the order
 *   startPayment(orderId, { returnUrl }) → { ok: true, url, totalCents, label } | refusal — the order priced again, then its payment link (rule 19): one hour, or `validityMinutes` (48 h for a request)
 *   issueDirect({ request, parties, … }) → { ok: true, voucherId } | refusal — « Payé » and « Offert » of the back-office: issued at once
 *
 * A request is `{ slug } | { composition, … }` (a one-shot, rule 46) plus `extraMinutes`, `addOns: [{ articleRef, qty }]` and, for a lodging campaign, `amountCents`.
 * Prices are never read from a campaign: the engine (`standaloneSale.quote`) is asked, for the outside customer, each time. Nothing exists before the bank confirms a
 * payment but the order (rule 19).
 */

const sdk = require('../sdk');
const rules = require('./voucherRules');
const campaignRules = require('./campaignRules');
const { createIdeas } = require('./ideas');
const { readBilling } = sdk.coreModule('billingAddress');
const { createExtrasPricing } = require('./extrasPricing');
const { OFFERED_NOTE } = require('./issuance');
const { paymentRequestNotice } = require('./voucherNotices');

const { EXTRA_PERSON_LABEL } = rules;
const promoCodes = sdk.coreModule('promoCodes');

const MAX_NAME = 40;
const MAX_MESSAGE = 200;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_MINUTES = 60;
// Loop dec3 hourly-gift-8 — the link answering a payment REQUEST (the buyer was told « sous 24 h »): 48 h, the direct « Nouveau bon » link keeps its hour.
const REQUEST_LINK_MINUTES = 48 * 60;
const BAND_WORDS = Object.freeze({ day: 'journée', evening: 'soirée' });
// The HTTP status a refusal of this service is answered with; any other code is a 400.
const REFUSAL_STATUS = Object.freeze({
  CAMPAIGN_UNKNOWN: 404, CAMPAIGN_CLOSED: 409, ONLINE_SALE_UNAVAILABLE: 409, PAYMENT_PENDING: 409, PAYMENT_PROVIDER_ERROR: 502,
  PROMO_UNKNOWN: 422, PROMO_NOT_YET: 422, PROMO_ENDED: 422, PROMO_UNAVAILABLE: 422, PROMO_NOT_FOR_PRODUCT: 422, PROMO_TOO_MANY_TRIES: 429,
});
const statusOf = (code) => REFUSAL_STATUS[code] || 400;

const refuse = (code, message, extra = {}) => ({
  ok: false, code, message, ...extra,
});

const RESOURCE_ACTIVITY = 'resource';
const LODGING_ACTIVITY = 'lodging';
const activityOfCampaign = (campaign) => (campaign.kind === 'resource' ? RESOURCE_ACTIVITY : LODGING_ACTIVITY);

const asInt = (v) => (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v);

/** « 2 h », « 1 h 30 », « 45 min » — a duration the way the shop says it. */
function durationText(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${String(rest).padStart(2, '0')}`;
}

function createOfferService({
  campaigns, orders, issuance, catalogue, engine, quoteStay, payments, transaction, visuals = null, vouchers = null, now = () => new Date(), resources = () => null, notify = () => {}, sendTemplate = null,
}) {
  const ideasByCampaign = new Map();
  const extrasPricing = createExtrasPricing({ engine, catalogue });

  function ideasFor(campaign) {
    if (!ideasByCampaign.has(campaign.id)) {
      ideasByCampaign.set(campaign.id, createIdeas({
        ideas: () => campaignRules.ideasOf((campaigns.find(campaign.id) || campaign).ideas),
        bounds: () => {
          const current = campaigns.find(campaign.id) || campaign;
          return { minAmountCents: current.minAmountCents, maxAmountCents: current.maxAmountCents };
        },
        quote: quoteStay,
        now,
        todayOf: rules.parisDate,
      }));
    }
    return ideasByCampaign.get(campaign.id);
  }

  /** The lodging ideas are priced by the stay engine: they are read again after a tariff change, or when the campaign's ideas or bounds change. */
  const invalidateIdeas = (campaignId) => {
    if (campaignId === undefined) ideasByCampaign.forEach((ideas) => ideas.invalidate());
    else if (ideasByCampaign.has(campaignId)) ideasByCampaign.get(campaignId).invalidate();
  };

  // ── pricing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const vatLinesOf = (lines, vatByRate) => {
    const grossByRate = new Map();
    lines.forEach((line) => grossByRate.set(line.vatRate, (grossByRate.get(line.vatRate) || 0) + line.totalCents));
    return vatByRate.filter((row) => grossByRate.has(row.rate)).map((row) => ({
      ratePercent: row.rate, htCents: grossByRate.get(row.rate) - row.vatCents, vatCents: row.vatCents,
    }));
  };

  /** What a composed voucher holds, as the pricing engine is asked for it: the included session, the extra time after it (its ranks continue), the options and the add-ons. */
  function engineRequestOf(contents) {
    const { resource } = contents;
    const period = resource.period || 'week';
    const lines = [{ articleRef: `resource:${resource.id}`, session: { band: resource.band, minutes: resource.includedMinutes, period } }];
    const descriptors = [{ kind: 'session', label: null }];
    if (resource.extraMinutes > 0) {
      lines.push({
        articleRef: `resource:${resource.id}`, session: {
          band: resource.band, minutes: resource.extraMinutes, rankOffsetMinutes: resource.includedMinutes, period,
        },
      });
      descriptors.push({ kind: 'extra', label: `Temps supplémentaire · ${durationText(resource.extraMinutes)}` });
    }
    // Rules 5, 12, 27 — the equipment of the people the voucher is sold for: a line of the sale the engine prices, read as its own « Personne supplémentaire » line right after the session.
    if (contents.equipment) { lines.push({ articleRef: contents.equipment.articleRef, quantity: contents.equipment.units, confirmed: true }); descriptors.push({ kind: 'equipment', label: EXTRA_PERSON_LABEL }); }
    // Rule 8 of specs/options/option-day-evening-prices.md — the options and add-ons are valued at the voucher's band and period, like its session.
    const moment = { band: resource.band, period };
    contents.options.forEach((o) => { lines.push({ articleRef: o.articleRef, quantity: o.qty, moment }); descriptors.push({ kind: 'option' }); });
    contents.addOns.forEach((o) => { lines.push({ articleRef: o.articleRef, quantity: o.qty, moment }); descriptors.push({ kind: 'addOn' }); });
    return { lines, descriptors };
  }

  /** The priced lines a voucher keeps with its contents: the invoice-style recap of its mail reads them, never the engine (specs/gift-vouchers/gift-voucher-campaigns.md rule 20). */
  const frozenLines = (lines) => lines.map(({
    label, qty, unitCents, totalCents, vatRate,
  }) => ({
    label, qty, unitCents, totalCents, vatRate,
  }));

  /** Rules 5, 17 — the engine's price of frozen contents, for the outside customer. */
  function priceContents(contents) {
    const { lines, descriptors } = engineRequestOf(contents);
    const answer = engine.quote({ lines });
    if (answer.status !== 200) return refuse('PRICE_UNAVAILABLE', answer.body && answer.body.error ? answer.body.error : 'Prix indisponible.');
    if (answer.refusals.length) return refuse('PRICE_UNAVAILABLE', answer.refusals[0].message, { refusals: answer.refusals });
    const { document } = answer;
    if (document.lines.length !== descriptors.length) return refuse('PRICE_UNAVAILABLE', 'Prix indisponible.');
    const priced = document.lines.map((line, index) => ({
      kind: descriptors[index].kind,
      articleRef: lines[index].articleRef,
      label: descriptors[index].label || (descriptors[index].kind === 'session' ? `${line.label} · ${BAND_WORDS[contents.resource.band]}${rules.periodSuffix(contents.resource)}` : line.label),
      detail: descriptors[index].kind === 'equipment' ? null : line.detail,
      qty: line.quantity,
      unitCents: line.unitCents,
      totalCents: line.totalCents,
      vatRate: line.vatRate,
    }));
    return {
      ok: true,
      lines: priced,
      totalCents: document.totals.totalCents,
      extrasCents: priced.filter((line) => line.kind === 'extra' || line.kind === 'addOn').reduce((sum, line) => sum + line.totalCents, 0),
      vat: document.vatByRate.map((row) => ({ rate: row.rate, cents: row.vatCents })),
      vatLines: vatLinesOf(priced, document.vatByRate),
    };
  }

  /** Rule 3 — a lodging voucher is a free amount inside the campaign's bounds, at the campaign's VAT rate. */
  function priceLodging(campaign, amountCents) {
    const amount = rules.checkAmountCents(amountCents, campaign);
    if (!amount.ok) return refuse(amount.code, amount.code === 'AMOUNT_INVALID' ? 'Montant invalide.' : 'Montant hors des bornes.');
    const split = rules.vatSplit(amount.cents, campaign.vatRatePercent);
    return {
      ok: true,
      lines: [{
        kind: 'amount', label: campaign.title, detail: null, qty: 1, unitCents: amount.cents, totalCents: amount.cents, vatRate: split.ratePercent,
      }],
      totalCents: amount.cents,
      extrasCents: 0,
      vat: [{ rate: split.ratePercent, cents: split.vatCents }],
      vatLines: null,
    };
  }

  // ── contents ──────────────────────────────────────────────────────────────────────────────────────────────────────

  const labelOf = (articleRef) => {
    const element = catalogue.element(articleRef);
    return element ? element.label : articleRef;
  };

  function addOnsProblem(campaign, asked) {
    if (asked === undefined || asked === null) return { value: [] };
    if (!Array.isArray(asked)) return { problem: refuse('ADDONS_INVALID', 'Options choisies : une liste est attendue.') };
    const value = [];
    for (const entry of asked) {
      const articleRef = entry && entry.articleRef;
      const qty = Number(asInt(entry && entry.qty === undefined ? 1 : entry && entry.qty));
      if (!campaign.addOns.includes(articleRef)) return { problem: refuse('ADDON_NOT_OFFERED', `Option choisie : « ${labelOf(articleRef)} » n’est pas proposée avec ce bon.`) };
      if (!Number.isInteger(qty) || qty < 1 || qty > campaignRules.MAX_QTY) return { problem: refuse('ADDON_QTY_INVALID', `Option choisie : la quantité de « ${labelOf(articleRef)} » va de 1 à ${campaignRules.MAX_QTY}.`) };
      if (value.some((v) => v.articleRef === articleRef)) return { problem: refuse('ADDON_DUPLICATE', `Option choisie : « ${labelOf(articleRef)} » figure deux fois.`) };
      value.push({ articleRef, label: labelOf(articleRef), qty });
    }
    return { value };
  }

  /** Rules 10-12 — the period asked: the one a campaign offers alone, the one chosen among two (required then), never one it does not offer. */
  function periodOf(campaign, asked, { cheapestWhenMissing = false } = {}) {
    const offered = campaign.periods && campaign.periods.length ? campaign.periods : ['week'];
    if (asked === undefined || asked === null || asked === '') {
      if (offered.length === 1) return { value: offered[0] };
      // The public routes stay backward compatible (K1): a caller that predates the period gets the cheapest one, what an older connector shows as « à partir de ».
      if (cheapestWhenMissing) {
        const priced = periodPrices(campaign);
        if (!priced.ok) return { problem: priced };
        return { value: priced.prices.reduce((best, p) => (p.priceCents < best.priceCents ? p : best), priced.prices[0]).period };
      }
      return { problem: refuse('PERIOD_REQUIRED', 'Période : semaine ou week-end est à choisir.') };
    }
    if (!rules.PERIODS.includes(asked) || !offered.includes(asked)) return { problem: refuse('PERIOD_NOT_OFFERED', 'Période : ce bon ne se vend pas pour cette période.') };
    return { value: asked };
  }

  function weekendWindowOf(resourceId) {
    const hook = resources();
    const window = hook && typeof hook.weekendWindow === 'function' ? hook.weekendWindow({ resourceId }) : null;
    return window ? { weekendWindow: window } : {};
  }

  /** The frozen contents a campaign sells for a request: the composition, the extra time asked (within what is offered) and the add-ons chosen. */
  function contentsFor(campaign, request, { cheapestWhenMissing = false } = {}) {
    if (campaign.kind === 'lodging') return { ok: true, contents: { kind: 'lodging' } };
    const comp = campaign.composition;
    const extra = request.extraMinutes === undefined || request.extraMinutes === null ? 0 : asInt(request.extraMinutes);
    if (!Number.isInteger(extra) || extra < 0) return refuse('EXTRA_TIME_INVALID', 'Temps supplémentaire : un nombre entier de minutes est attendu.');
    if (extra > campaign.extraTimeMaxMinutes) {
      return refuse('EXTRA_TIME_NOT_OFFERED', campaign.extraTimeMaxMinutes === 0
        ? 'Temps supplémentaire : non proposé avec ce bon.'
        : `Temps supplémentaire : ${durationText(campaign.extraTimeMaxMinutes)} au plus.`);
    }
    const addOns = addOnsProblem(campaign, request.addOns);
    if (addOns.problem) return addOns.problem;
    const period = periodOf(campaign, request.period, { cheapestWhenMissing, campaign });
    if (period.problem) return period.problem;
    const party = partyOf(comp.resourceId, request.people);
    if (party.problem) return party.problem;
    return {
      ok: true,
      contents: {
        kind: 'resource',
        title: `${campaign.title} · ${rules.PERIOD_LABELS[period.value]}`,
        resource: {
          period: period.value,
          id: comp.resourceId,
          name: labelOf(`resource:${comp.resourceId}`),
          band: comp.band,
          minutes: comp.minutes + extra,
          includedMinutes: comp.minutes,
          extraMinutes: extra,
          // Rule 9 of specs/resources/hourly-weekend-window.md — the weekend window in force at the sale: the voucher is judged with it, whatever the resource's window becomes.
          ...weekendWindowOf(comp.resourceId),
        },
        options: comp.options.map((o) => ({ articleRef: o.articleRef, label: labelOf(o.articleRef), qty: o.qty })),
        ...party.value,
        addOns: addOns.value,
      },
    };
  }

  /**
   * Rules 5, 12-13, 17 — the people a bath voucher is sold for, frozen in its contents with the equipment they owe (`people`, `equipment: { articleRef, label, units }`). Inert for a resource with
   * no equipment per person (rule 2). No people asked (an old connector, a campaign's base contents) freezes nothing: the voucher then reads as the party the price includes (rule 17).
   */
  function partyOf(resourceId, asked) {
    const hook = resources();
    const limits = hook && hook.limits ? hook.limits({ resourceId }) : null;
    const equipment = limits && limits.ok ? limits.equipment : null;
    if (!equipment || asked === undefined || asked === null || asked === '') return { value: {} };
    const people = asInt(asked);
    if (!Number.isInteger(people) || people < 1 || people > limits.maxPeople) return { problem: refuse('PEOPLE_INVALID', `Nombre de personnes : de 1 à ${limits.maxPeople}.`, { field: 'people' }) };
    const units = Math.max(0, people - equipment.included);
    return { value: { people, ...(units > 0 ? { equipment: { articleRef: equipment.articleRef, label: EXTRA_PERSON_LABEL, units } } : {}) } };
  }

  /** Rules 17, 46 — the campaign a request names, or the one-shot it composes. `admin` may also use the lodging campaign by default, whatever its state. */
  function campaignOf(request, { admin }) {
    if (request.composition !== undefined && request.composition !== null) {
      if (!admin) return refuse('CAMPAIGN_UNKNOWN', 'Offre inconnue.');
      const composition = campaignRules.validateComposition(request.composition, { catalogue, periods: rules.PERIODS.includes(request.period) ? [request.period] : ['week'] });
      if (!composition.ok) return refuse('COMPOSITION_INVALID', composition.errors[0].message, { errors: composition.errors });
      // What the operator picks for one voucher is offered with it: the add-ons bought and the extra time asked are inside what the one-shot offers.
      const askedAddOns = (Array.isArray(request.addOns) ? request.addOns : []).map((entry) => entry && entry.articleRef).filter(Boolean);
      const candidate = {
        name: 'Bon sur mesure',
        title: typeof request.title === 'string' && request.title.trim() ? request.title.trim().slice(0, 80) : 'Bon sur mesure',
        kind: 'resource',
        state: 'closed',
        oneShot: true,
        slug: null,
        validityMonths: request.validityMonths === undefined ? rules.DEFAULT_VALIDITY_MONTHS : asInt(request.validityMonths),
        periods: rules.PERIODS.includes(request.period) ? [request.period] : ['week'],
        composition: composition.value,
        addOns: [...new Set([...(Array.isArray(request.offeredAddOns) ? request.offeredAddOns : []), ...askedAddOns])],
        extraTimeMaxMinutes: Math.max(Number(asInt(request.extraTimeMaxMinutes)) || 0, Number(asInt(request.extraMinutes)) || 0),
        ideas: [],
        minAmountCents: null,
        maxAmountCents: null,
        vatRatePercent: null,
        voucherVisualId: request.voucherVisualId,
      };
      const checked = campaignRules.validateCampaign(candidate, {
        catalogue, campaigns, visuals, oneShot: true,
      });
      if (!checked.ok) return refuse('COMPOSITION_INVALID', checked.errors[0].message, { errors: checked.errors });
      return { ok: true, campaign: checked.value };
    }
    if (request.slug === undefined || request.slug === null || request.slug === '') {
      const lodging = admin ? campaigns.firstLodging() : campaigns.onSale().find((c) => c.kind === 'lodging');
      return lodging ? withValidity(lodging, request, { admin }) : refuse('CAMPAIGN_UNKNOWN', 'Offre inconnue.');
    }
    const campaign = campaigns.findBySlug(request.slug);
    if (!campaign || campaign.oneShot) return refuse('CAMPAIGN_UNKNOWN', 'Offre inconnue.');
    if (campaign.state !== 'on_sale') return refuse('CAMPAIGN_CLOSED', 'Cette offre n’est plus en vente.');
    return withValidity(campaign, request, { admin });
  }

  /** Rule 13 — « Nouveau bon » prefills the campaign's validity and may change it, from the short list; the site's giver never chooses. */
  function withValidity(campaign, request, { admin }) {
    if (!admin || request.validityMonths === undefined || request.validityMonths === null || request.validityMonths === '') return { ok: true, campaign };
    const months = asInt(request.validityMonths);
    if (!rules.VALIDITY_CHOICES.includes(months)) return refuse('VALIDITY_INVALID', rules.VALIDITY_REFUSAL);
    return { ok: true, campaign: { ...campaign, validityMonths: months, validityAsked: true } };
  }

  // The validity an operator picked for this voucher is frozen with its contents; otherwise the voucher follows its campaign's.
  const validityOf = (campaign) => (campaign.validityAsked ? { validityMonths: campaign.validityMonths } : {});

  function priceRequest(campaign, request, { admin = false } = {}) {
    if (campaign.kind === 'lodging') {
      const priced = priceLodging(campaign, request.amountCents);
      return priced.ok ? { ...priced, contents: { kind: 'lodging', ...validityOf(campaign) } } : priced;
    }
    const contents = contentsFor(campaign, request, { cheapestWhenMissing: !admin });
    if (!contents.ok) return contents;
    const priced = priceContents(contents.contents);
    return priced.ok ? { ...priced, contents: { ...contents.contents, ...validityOf(campaign), lines: frozenLines(priced.lines) } } : priced;
  }

  /**
   * Promo codes rules 5-8, 13 — the code typed with a site order, judged on the face value of the contents. Only a content voucher takes one: an amount voucher (a free amount of
   * lodging) never does, a one-shot of the back-office neither. → the provider's answer (`ok` with the discount, or a refusal).
   */
  function judgePromo(campaign, baseCents, promo) {
    const applicable = campaign.kind === 'resource' && !campaign.oneShot;
    const answer = promoCodes.judge({
      kind: 'voucher', itemIds: [campaign.id], code: promo.code, baseCents, visitor: promo.visitor, lang: promo.lang, applicable,
    });
    return answer.none ? promoCodes.unavailable(promo.lang) : answer;
  }

  /** Rules 5, 17, 26 — the price of a request, for the site and the back-office alike. `promo` (`{ code, visitor, lang }`, the site's only) is judged here and shown, never held. */
  function price(request, { admin = false, promo = null } = {}) {
    const body = request && typeof request === 'object' ? request : {};
    const found = campaignOf(body, { admin });
    if (!found.ok) return found;
    const priced = priceRequest(found.campaign, body, { admin });
    // Rule 13 — the end of the voucher is the server's to compute: the recap says « Valable jusqu'au … » from it.
    const validUntil = rules.expiryFor(rules.parisDate(now()), found.campaign.validityMonths);
    if (!priced.ok) return priced;
    const answered = {
      ...priced, kind: found.campaign.kind, title: found.campaign.title, validUntil, discountCents: 0, dueCents: priced.totalCents,
    };
    if (!promo || !promo.code || admin) return answered;
    const judged = judgePromo(found.campaign, priced.totalCents, promo);
    if (!judged.ok) return { ...answered, promoRefusal: promoCodes.refusalOf(judged) };
    // The VAT of what is paid, not of the face value: the discount shared over the VAT lines like the books and the invoice will.
    const net = priced.vatLines ? rules.vatLinesOf({ vatLines: JSON.stringify(priced.vatLines), discountCents: judged.discountCents }).map((line) => ({ rate: line.ratePercent, cents: line.vatCents })) : answered.vat;
    return {
      ...answered, vat: net, promo: promoCodes.projectionOf(judged), discountCents: judged.discountCents, dueCents: priced.totalCents - judged.discountCents,
    };
  }

  /**
   * Rule 66 — what a campaign sells before the buyer adds time or options, for one period (the cheapest when none is named): the frozen contents the back of its voucher is read
   * from. → `{ ok, contents }` | refusal.
   */
  const baseContents = (campaign, period) => contentsFor(campaign, period ? { period } : {}, { cheapestWhenMissing: true });

  // ── the offer ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The lines a buyer reads under « Votre bon comprend », in generic French: the session with its hours, then each option. */
  function contentLines(contents) {
    const { resource } = contents;
    const element = catalogue.element(`resource:${resource.id}`);
    const mode = element && element.modes.find((m) => m.band === resource.band);
    const hours = mode ? ` · de ${mode.from} à ${mode.to}` : '';
    return [
      {
        kind: 'session', articleRef: `resource:${resource.id}`, label: resource.name, detail: `${durationText(resource.includedMinutes)} en ${BAND_WORDS[resource.band]}${rules.periodSuffix(resource)}${hours}`, qty: 1,
      },
      ...contents.options.map((o) => ({
        kind: 'option', articleRef: o.articleRef, label: o.label, detail: null, qty: o.qty,
      })),
    ];
  }

  // Rule 11, amended by specs/resources/hourly-weekend-window.md rule 12 — what a period means for a voucher of this band, in the words the page shows under the period control (and as a fact when only one
  // period is sold). The hourly plugin writes the sentence from the weekend window in force: a new voucher buys what the window says today.
  function hintOf(campaign, period, lang = 'fr') {
    const hook = resources();
    if (!hook || typeof hook.weekendText !== 'function' || !campaign.composition) return null;
    return hook.weekendText({ resourceId: campaign.composition.resourceId, band: campaign.composition.band, period, lang }) || null;
  }

  /** Rules 10-11 — the price of the base contents for each period the campaign sells, the cheapest first as « à partir de ». → `{ ok, periods: [{ period, priceCents, label }] }` | refusal. */
  function periodPrices(campaign) {
    const prices = [];
    for (const period of (campaign.periods && campaign.periods.length ? campaign.periods : ['week'])) {
      const base = contentsFor(campaign, { period });
      if (!base.ok) return base;
      const priced = priceContents(base.contents);
      if (!priced.ok) return priced;
      prices.push({
        period, priceCents: priced.totalCents, label: rules.PERIOD_LABELS[period], hint: hintOf(campaign, period), hintEn: hintOf(campaign, period, 'en'), base: base.contents,
      });
    }
    // The cheapest first, as the docstring says (ties keep the order week, weekend): the first period is the one the page opens on and the one the top-level `contents` and `extraTime.prices` are for.
    return { ok: true, prices: prices.sort((a, b) => a.priceCents - b.priceCents) };
  }

  function describeResource(campaign) {
    const priced = periodPrices(campaign);
    if (!priced.ok) return priced;
    const cheapest = priced.prices.reduce((best, p) => (p.priceCents < best.priceCents ? p : best), priced.prices[0]);
    const element = catalogue.element(`resource:${campaign.composition.resourceId}`);
    const mode = element && element.modes.find((m) => m.band === campaign.composition.band);
    const step = mode ? mode.slotMinutes : null;
    const extraTimeFor = (period) => extrasPricing.extraTime({
      resourceId: campaign.composition.resourceId,
      band: campaign.composition.band,
      rankOffsetMinutes: campaign.composition.minutes,
      stepMinutes: step,
      maxMinutes: campaign.extraTimeMaxMinutes,
      period,
    });
    const addOnsFor = (period) => extrasPricing.priced(
      campaign.addOns.map((articleRef) => ({ articleRef, label: labelOf(articleRef), maxQty: campaignRules.MAX_QTY })),
      { moment: { band: campaign.composition.band, period } },
    );
    return {
      ok: true,
      view: {
        slug: campaign.slug,
        kind: 'resource',
        title: campaign.title,
        validityMonths: campaign.validityMonths,
        band: mode ? { key: mode.band, label: BAND_WORDS[mode.band], from: mode.from, to: mode.to } : null,
        contents: contentLines(cheapest.base),
        contentsByPeriod: Object.fromEntries(priced.prices.map((p) => [p.period, contentLines(p.base)])),
        // Rule 10 bis of specs/options/option-day-evening-prices.md — the add-ons are shown at the campaign's band and at the period picked: one table per period, the cheapest period's on top.
        addOns: addOnsFor(cheapest.period),
        addOnsByPeriod: Object.fromEntries(priced.prices.map((p) => [p.period, addOnsFor(p.period)])),
        // The English hint rides on each period without being part of its shape (not enumerable): `localize` reads it for an English answer, a French one never shows it.
        periods: priced.prices.map(({ period, priceCents, label, hint, hintEn }) => Object.defineProperty({ period, priceCents, label, hint }, 'hintEn', { value: hintEn, enumerable: false })),
        extraTime: campaign.extraTimeMaxMinutes > 0 && step ? {
          maxMinutes: campaign.extraTimeMaxMinutes,
          stepMinutes: step,
          prices: extraTimeFor(cheapest.period),
          pricesByPeriod: Object.fromEntries(priced.prices.map((p) => [p.period, extraTimeFor(p.period)])),
        } : null,
        totalCents: cheapest.priceCents,
        // Rule 12 — the party a voucher of this resource is sold for, only when the resource has an equipment per person (rule 2); the included count is never named (rule 9).
        people: partyLimitsOf(campaign.composition.resourceId),
      },
    };
  }

  function partyLimitsOf(resourceId) {
    const hook = resources();
    const limits = hook && hook.limits ? hook.limits({ resourceId }) : null;
    return limits && limits.ok && limits.equipment ? { max: limits.maxPeople } : null;
  }

  async function describeLodging(campaign) {
    const ideas = await ideasFor(campaign).read();
    return {
      slug: campaign.slug,
      kind: 'lodging',
      title: campaign.title,
      validityMonths: campaign.validityMonths,
      minAmountCents: campaign.minAmountCents,
      maxAmountCents: campaign.maxAmountCents,
      fromCents: ideas.length ? Math.min(...ideas.map((i) => i.fromCents)) : null,
      ideas,
    };
  }

  /** Rule 6 — whether a campaign can be offered now: `{ priceable: true, totalCents }` (a lodging campaign has no price of its own), or the engine's reason it cannot. */
  function campaignStatus(campaign) {
    if (campaign.kind === 'lodging') return { priceable: true, totalCents: null };
    const described = describeResource(campaign);
    return described.ok ? { priceable: true, totalCents: described.view.totalCents } : { priceable: false, reason: described.message };
  }

  async function offer({ withOmitted = false } = {}) {
    const views = [];
    const omitted = [];
    for (const campaign of campaigns.onSale()) {
      if (campaign.kind === 'lodging') {
        views.push(await describeLodging(campaign)); // eslint-disable-line no-await-in-loop
      } else {
        const described = describeResource(campaign);
        if (described.ok) views.push(described.view);
        else omitted.push({ id: campaign.id, name: campaign.name, reason: described.message });
      }
    }
    const lodging = views.find((v) => v.kind === 'lodging');
    return {
      campaigns: views,
      ...(lodging ? {
        minAmountCents: lodging.minAmountCents, maxAmountCents: lodging.maxAmountCents, validityMonths: lodging.validityMonths, ideas: lodging.ideas,
      } : {}),
      ...(withOmitted ? { omitted } : {}),
    };
  }

  // ── the parties of an order ───────────────────────────────────────────────────────────────────────────────────────

  const textProblem = (value, max) => value !== undefined && value !== null && (typeof value !== 'string' || value.length > max);

  /**
   * Rules 18, 41 and site-outside-resource-booking rule 32 — who the voucher is for (first and last name, both required) and from, the message and the e-mail. `emailRequired` for a site order and a payment link; `legacyName` (public orders only) still takes the single `recipientName` of a connector before 1.24.0 as the first name, optional as it was.
   * `billing` (site orders) also reads the buyer's billing details (`billing.js`). → `{ ok, value }` | `{ ok: false, code, field?, message? }`.
   */
  function partiesOf(rawBody, { emailRequired, legacyName = false, billing = false }) {
    const legacy = legacyName && rawBody.recipientFirstName === undefined && rawBody.recipientLastName === undefined && rawBody.recipientName !== undefined && rawBody.recipientName !== null;
    const body = legacy ? { ...rawBody, recipientFirstName: rawBody.recipientName, recipientLastName: '' } : rawBody;
    const names = [['recipientFirstName', 'RECIPIENT_FIRST_NAME_REQUIRED'], ['recipientLastName', 'RECIPIENT_LAST_NAME_REQUIRED']];
    for (const [field] of names) {
      if (textProblem(body[field], MAX_NAME)) return { ok: false, code: 'FIELD_INVALID', field };
    }
    if (textProblem(body.senderName, MAX_NAME) || textProblem(body.message, MAX_MESSAGE)) return { ok: false, code: 'FIELD_INVALID' };
    const clean = (value) => (typeof value === 'string' ? value.trim() : '');
    for (const [field, code] of names) {
      if (!legacy && !clean(body[field])) return { ok: false, code, field };
    }
    if (body.language !== undefined && body.language !== 'fr' && body.language !== 'en') return { ok: false, code: 'FIELD_INVALID' };
    if (body.email !== undefined && body.email !== null && typeof body.email !== 'string') return { ok: false, code: 'EMAIL_INVALID' };
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (email.length > MAX_EMAIL || (emailRequired && !email) || (email && !EMAIL.test(email))) return { ok: false, code: 'EMAIL_INVALID' };
    // Sale-invoice-billing-address rules 1-2 — a site order carries its billing details, judged here; a connector older than the « Facturation » group sends none, and the placeholder covers it.
    let billed = null;
    if (billing && body.billing !== undefined) {
      billed = readBilling(body.billing);
      if (!billed.ok) return { ok: false, code: 'BILLING_INVALID', field: billed.field, message: billed.message };
    }
    return {
      ok: true,
      value: {
        ...(billed ? { billing: billed.value } : {}),
        recipientFirstName: clean(body.recipientFirstName), recipientLastName: clean(body.recipientLastName), senderName: clean(body.senderName), message: clean(body.message), email, language: body.language === 'en' ? 'en' : 'fr',
      },
    };
  }

  // ── orders and payment ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * The terms an order must be accepted under (rule 37): the campaign's activity — the lodging terms for a lodging campaign, the resource's for a composed one. → `{ ok, activity }`.
   */
  function activityOf(request, { admin = false } = {}) {
    const found = campaignOf(request && typeof request === 'object' ? request : {}, { admin });
    return found.ok ? { ok: true, activity: activityOfCampaign(found.campaign) } : found;
  }

  /**
   * `afterInsert(order, campaign)` runs in the transaction that writes the order, so what must exist with it (the buyer's acceptance of the terms) exists with it or not at all.
   */
  function createOrder({
    request, parties, source, createdBy = 'public', paymentMethod = null, visitorHash = null, afterInsert = null, admin = false, vatOverride, promo = null,
  }) {
    const body = request && typeof request === 'object' ? request : {};
    const found = campaignOf(body, { admin });
    if (!found.ok) return found;
    const priced = priceRequest(found.campaign, body, { admin });
    if (!priced.ok) return priced;
    const vatLines = vatOverride === undefined ? priced.vatLines : vatOverride;
    // Promo codes rule 6 — judged here once more, authoritatively; the use itself is held inside the transaction below.
    const typed = promo && promo.code && !admin ? promo : null;
    const judged = typed ? judgePromo(found.campaign, priced.totalCents, typed) : null;
    if (judged && !(judged.ok && judged.discountCents > 0)) {
      return refuse(judged.code || 'PROMO_UNAVAILABLE', judged.message || promoCodes.unavailable(typed.lang).message, { field: 'promoCode' });
    }
    const discountCents = judged ? judged.discountCents : 0;
    let issued = null;
    let order;
    try {
      order = transaction(() => {
        const campaignId = found.campaign.id === undefined ? campaigns.insert(found.campaign) : found.campaign.id;
        const created = orders.create({
          amountCents: priced.totalCents,
          ...parties,
          visitorHash,
          source,
          paymentMethod,
          createdBy,
          campaignId,
          contents: priced.contents,
          vatLines,
          promoCode: judged ? judged.code : null,
          discountCents,
        });
        if (afterInsert) afterInsert(created, { ...found.campaign, id: campaignId });
        if (judged) {
          const held = promoCodes.hold({
            kind: 'voucher',
            itemIds: [campaignId],
            code: typed.code,
            baseCents: priced.totalCents,
            ref: `voucher:${created.id}`,
            subject: { label: `Commande de bon n° ${created.id}`, clientName: String(parties.senderName || '').trim(), path: '/bons-cadeaux' },
            visitor: typed.visitor,
            lang: typed.lang,
          });
          if (!held.ok) throw Object.assign(new Error(held.code), { promoRefusal: held.none ? promoCodes.unavailable(typed.lang) : held });
          // Rule 13 — a voucher paid 0 €: no payment link, issued at once, its use confirmed with it.
          if (discountCents >= priced.totalCents) issued = issuance.issue({ orderId: created.id, actor: 'public', idempotencyKey: `issue:free:${created.id}` });
        }
        return created;
      });
    } catch (error) {
      if (!error || !error.promoRefusal) throw error;
      return refuse(error.promoRefusal.code, error.promoRefusal.message, { field: 'promoCode' });
    }
    return {
      ok: true,
      order,
      price: {
        ...priced, kind: found.campaign.kind, title: found.campaign.title, discountCents, dueCents: priced.totalCents - discountCents,
      },
      ...(issued ? { issued } : {}),
    };
  }

  /** Rule 29 — one payment-link item per priced line of the voucher (the session, « Personne supplémentaire », the options, the add-ons): the total is the order's, or the link keeps its single item. */
  function linkItemsOf(lines, totalCents, discountCents = 0) {
    // A promo code's discount is shared over the priced lines in proportion, so the link still carries one item per line, at the VAT rate of each, and adds up to what is asked.
    const shares = rules.allocate(discountCents, lines.map((line) => line.totalCents));
    const items = lines.map((line, index) => ({ line, net: line.totalCents - shares[index] })).filter(({ net }) => net > 0).map(({ line, net }) => ({
      title: line.label, quantity: line.qty, totalCents: net, vatRatePercent: Number(line.vatRate) || 0,
    }));
    return items.length && items.reduce((sum, item) => sum + item.totalCents, 0) === totalCents ? items : null;
  }

  /** Rule 19 — an order whose campaign is not on sale (or whose composition cannot be priced) any more cannot be paid; otherwise it is priced again, right now. */
  function repriceOrder(order) {
    const campaign = order.campaignId ? campaigns.find(order.campaignId) : null;
    if (!campaign) return refuse('CAMPAIGN_UNKNOWN', 'Offre inconnue.');
    if (!campaign.oneShot && campaign.state !== 'on_sale') return refuse('CAMPAIGN_CLOSED', 'Cette offre n’est plus en vente.');
    const held = rules.contentsOf(order);
    const priced = held.kind === 'lodging' ? priceLodging(campaign, order.amountCents) : priceContents(held);
    if (!priced.ok) return priced;
    const contents = held.kind === 'lodging' ? held : { ...held, lines: frozenLines(priced.lines) };
    // Promo codes rule 6 — the order keeps the discount it was made with, whatever the code has become since; it is never above the contents' price now.
    const discountCents = Math.min(Number(order.discountCents) || 0, priced.totalCents);
    if (priced.totalCents !== order.amountCents || discountCents !== (Number(order.discountCents) || 0) || JSON.stringify(contents) !== order.contents || (priced.vatLines && JSON.stringify(priced.vatLines) !== order.vatLines)) {
      orders.reprice(order.id, {
        amountCents: priced.totalCents, contents, vatLines: priced.vatLines, discountCents,
      });
    }
    const dueCents = priced.totalCents - discountCents;
    return {
      ok: true,
      totalCents: dueCents,
      items: contents.kind === 'resource' ? linkItemsOf(priced.lines, dueCents, discountCents) : null,
      label: contents.kind === 'resource' ? `${contents.title} · ${rules.formatEuros(dueCents)}` : `Bon cadeau de ${rules.formatEuros(dueCents)}`,
    };
  }

  /** Rule 19 — the order priced again and its one-hour payment link minted; `returnUrl` is where the bank sends the buyer back (null for a link mailed by the operator). */
  async function startPayment(orderId, { returnUrl = null, validityMinutes = LINK_MINUTES } = {}) {
    const order = orders.find(orderId);
    if (!order) return refuse('VOUCHER_ORDER_NOT_FOUND', 'Bon introuvable.');
    if (order.state === 'issued') return refuse('VOUCHER_ORDER_PAID', 'Le bon est déjà payé.');
    const repriced = repriceOrder(order);
    if (!repriced.ok) return repriced;
    // Promo codes rule 13 — the contents now cost no more than the order's discount: nothing to pay, the voucher is issued at once rather than a 0 € link asked.
    if (repriced.totalCents <= 0) {
      const issued = issuance.issue({ orderId: order.id, actor: 'public', idempotencyKey: `issue:free:${order.id}` });
      return { ok: true, free: true, issued };
    }
    let link;
    try {
      link = await payments.saleLink({
        ref: order.id, title: repriced.label, amountCents: repriced.totalCents, validityMinutes, ...(repriced.items ? { items: repriced.items } : {}),
      }, { redirectUrl: returnUrl });
    } catch (error) {
      if (error && error.error === 'LINK_ALREADY_PAID') return refuse('PAYMENT_PENDING', 'Un paiement est en cours de confirmation.');
      if (error && error.error === 'NO_PAYMENT_PROVIDER') return refuse('ONLINE_SALE_UNAVAILABLE', 'La vente en ligne n’est pas disponible pour le moment.');
      return refuse('PAYMENT_PROVIDER_ERROR', 'Le paiement n’a pas pu être préparé.');
    }
    orders.setLink(order.id, link.linkId);
    const campaign = order.campaignId ? campaigns.find(order.campaignId) : null;
    return {
      ok: true,
      url: link.url,
      totalCents: repriced.totalCents,
      label: repriced.label,
      language: order.language === 'en' ? 'en' : 'fr',
      activity: campaign ? activityOfCampaign(campaign) : LODGING_ACTIVITY,
      clientLabel: String(order.senderName || '').trim() || `${order.recipientFirstName || ''} ${order.recipientLastName || ''}`.trim(),
    };
  }

  /** The voucher of an order as the buyer and the owner read it: its contents and what is due. */
  function requestLabelOf(order) {
    const held = rules.contentsOf(order);
    const euros = rules.formatEuros(order.amountCents - (Number(order.discountCents) || 0));
    return held.kind === 'resource' ? `${held.title} · ${euros}` : `Bon cadeau de ${euros}`;
  }

  /**
   * Payment-failure-fallback rules 7-8 — the buyer whose payment failed asks the owner to follow up: the pending order is marked once (a second call changes nothing and mails nothing),
   * the owner is told, the buyer gets a short confirmation. A mail that fails never undoes the request.
   */
  async function requestPayment(orderId) {
    const order = orders.find(orderId);
    if (!order) return refuse('VOUCHER_ORDER_NOT_FOUND', 'Bon introuvable.');
    if (order.state === 'issued') return refuse('VOUCHER_ALREADY_ISSUED', 'Ce bon est déjà payé.');
    if (!orders.markRequested(order.id)) return { ok: true, requested: true };
    const label = requestLabelOf(order);
    notify(paymentRequestNotice({ order, label }));
    if (sendTemplate && order.email) {
      await sendTemplate({
        stableKey: 'voucher_payment_request',
        to: order.email,
        lang: order.language === 'en' ? 'en' : 'fr',
        vars: { voucherLabel: label },
        flags: {},
        key: `gift-voucher-request:${order.id}`,
        record: {
          kind: 'voucher-request', label: 'Demande de règlement du bon', mailKey: `gift-voucher-request:${order.id}`, automatic: true, clientLabel: String(order.senderName || '').trim(), placeLabel: 'Commande de bon',
        },
      }).catch(() => {});
    }
    return { ok: true, requested: true };
  }

  /**
   * Rule 41 — « Payé » and « Offert »: the order and its voucher in one transaction. « Offert » records no sale and no VAT: its amount is the value of the contents, its
   * ledger reads « Offert par l'établissement » with the operator's name, and the books skip it.
   */
  function issueDirect({
    request, parties, outcome, paymentMethod, actor, issueDate = null, internalCash = false,
  }) {
    const offered = outcome === 'offered';
    return transaction(() => {
      const created = createOrder({
        request, parties, source: 'manual', createdBy: actor, paymentMethod: offered ? rules.OFFERED_METHOD : paymentMethod, admin: true, vatOverride: offered ? [] : undefined,
      });
      if (!created.ok) return created;
      const issued = issuance.issue({
        orderId: created.order.id, actor, issueDate, note: offered ? OFFERED_NOTE : null,
      });
      // Online-sale-invoices rules 7-8 — a cash sale kept in the caisse interne is fixed here, once, with the voucher.
      if (internalCash) vouchers.setInternalCash(issued.voucherId);
      return { ok: true, voucherId: issued.voucherId, price: created.price };
    });
  }

  return {
    offer, baseContents, price, campaignStatus, activityOf, createOrder, repriceOrder, startPayment, requestPayment, issueDirect, partiesOf, invalidateIdeas, durationText,
  };
}

module.exports = {
  createOfferService, durationText, statusOf, activityOfCampaign, LINK_MINUTES, REQUEST_LINK_MINUTES,
};
