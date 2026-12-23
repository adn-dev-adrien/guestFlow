/**
 * `/public/v1/sessions/*` (specs/site/site-outside-resource-booking.md §4.4): the website's booking of a session outside a stay. Behind the public key and the visitor context (the router).
 * The confirmation asks for the signed proof of work and has the booking-request limiter's budget. Thin: parse, guard, call `publicSessionService`, answer. Every rule, price and
 * sentence is the service's.
 */

const texts = require('./publicTextsEn');

const MAX_RETURN_PATH = 200;
const UNPROCESSABLE = 422;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function buildPublicSessionController({
  service, proof, respond, siteOrigin, names = (lang) => require('../sdk').coreModule('translationResolver').forLang(lang),
}) {
  const bodyOf = (req) => (isObject(req.body) ? req.body : {});

  // A refusal of a write is a 422, the lodging tunnel's answer: the limiter of the booking requests gives its hit back (an answer a visitor corrects costs him nothing).
  // The page's language (`lang`, stated by the connector on every call): the answer is said in it, the service stays French (rule 41).
  const answer = (req, res, result, { refused = null } = {}) => {
    const lang = texts.languageOf(req);
    res.set('Cache-Control', 'no-store');
    if (result.ok) return respond.ok(res, texts.localize(result.data, lang, lang === 'en' ? names('en') : null));
    const details = [
      ...(result.field ? [{ field: result.field, ...(result.currentVersionId ? { currentVersionId: result.currentVersionId, currentVersion: result.currentVersion } : {}) }] : []),
      ...(result.horizonUntil ? [{ horizonUntil: result.horizonUntil }] : []),
    ];
    const status = result.status || 400;
    return respond.fail(res, refused && status < 500 ? refused : status, result.code, texts.messageOf(result, lang), details.length ? details : undefined);
  };

  const invalid = (req, res) => respond.fail(res, 400, 'BODY_INVALID', texts.messageOf({ message: 'Demande invalide.' }, texts.languageOf(req)));

  /** The page the visitor leaves for the bank, and comes back to: the site's origin and a path only, never an address of the request's own. */
  function returnUrlOf(path) {
    const origin = siteOrigin();
    if (!origin || typeof path !== 'string') return null;
    const clean = path.trim().replace(/#.*$/, '');
    if (!clean.startsWith('/') || clean.startsWith('//') || clean.length > MAX_RETURN_PATH || /[\s\\]/.test(clean)) return null;
    return `${origin}${clean}`;
  }

  const resources = (req, res) => answer(req, res, { ok: true, data: service.resources() });

  const slots = (req, res) => {
    const body = bodyOf(req);
    if (typeof body.from !== 'string' || typeof body.to !== 'string') return invalid(req, res);
    return answer(req, res, service.slots({
      resourceId: body.resourceId, from: body.from, to: body.to, minutes: body.minutes,
    }));
  };

  const quote = (req, res) => {
    const body = bodyOf(req);
    if (typeof body.start !== 'string') return invalid(req, res);
    return answer(req, res, service.quote({
      resourceId: body.resourceId,
      start: body.start,
      minutes: body.minutes,
      people: body.people,
      addOns: body.addOns,
      promoCode: body.promoCode,
      visitor: req.visitor || {},
      language: texts.languageOf(req),
    }));
  };

  const confirm = async (req, res) => {
    const body = bodyOf(req);
    if (typeof body.start !== 'string') return invalid(req, res);
    if (!proof(req).ok) return respond.fail(res, UNPROCESSABLE, 'PROOF_INVALID', texts.messageOf({ message: 'Vérification impossible, recommencer.' }, texts.languageOf(req)));
    const result = await service.confirm({
      resourceId: body.resourceId,
      start: body.start,
      minutes: body.minutes,
      addOns: body.addOns,
      promoCode: body.promoCode,
      people: body.people,
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email,
      phone: body.phone,
      termsVersionId: body.termsVersionId,
      billing: body.billing,
      returnUrl: returnUrlOf(body.returnPath),
      language: texts.languageOf(req),
      visitor: req.visitor || {},
    });
    return answer(req, res, result, { refused: UNPROCESSABLE });
  };

  const status = async (req, res) => answer(req, res, await service.status(String(req.params.ref)));

  const request = async (req, res) => answer(req, res, await service.request(String(req.params.ref)));

  return {
    resources, slots, quote, confirm, status, request,
  };
}

module.exports = { buildPublicSessionController };
