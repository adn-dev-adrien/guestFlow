/**
 * The operator's side of « Mon bain » (specs/guest-app/guest-app-bath-session-access.md rules 4, 20): the Studio's bath spaces, and the link of an outside booking on the fiche « Passage ».
 *
 *   GET  /api/guest-app/bath-spaces            every hourly resource sold outside a stay with its space
 *   GET  /api/guest-app/studio/bath-spaces/:resourceId   one space
 *   PUT  /api/guest-app/bath-spaces/:resourceId  `{ enabled?, modules?, heroMediaId?, giftUrl?, bookUrl?, contacts? }`
 *   GET  /api/resource-bookings/:id/guest-link          `{ url, qrDataUri, createdAt }` or 409 with the reason
 *   POST /api/resource-bookings/:id/guest-link          `{ regenerate? }` — « Régénérer le lien »
 *   POST /api/resource-bookings/:id/guest-link/send-confirmation  `{ sent, email }` or 409 `NO_EMAIL` / `TEMPLATE_DISABLED`
 */

const QRCode = require('qrcode');
const { modulesInputError, readModules, MODULES } = require('../bathModules');
const { isUrl } = require('../models/bathSpacesModel');
const { sessionLinkUrl } = require('../qrPoster');
const { MISSING: MISSING_APP_ADDRESS } = require('../appAddress');

const MAX_CONTACTS = 10;
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const idOf = (value) => (/^\d+$/.test(String(value)) && Number(value) > 0 ? Number(value) : null);
const bounded = (v, max) => typeof v === 'string' && v.length <= max;

function contactsError(contacts) {
  if (!Array.isArray(contacts) || contacts.length > MAX_CONTACTS) return 'La liste des contacts est invalide.';
  const bad = contacts.some((c) => !isObject(c) || !bounded(c.name, 80) || !c.name.trim()
    || (c.role !== undefined && !bounded(c.role, 80)) || (c.phone !== undefined && !bounded(c.phone, 30)) || (c.whatsapp !== undefined && !bounded(c.whatsapp, 30)) || (c.email !== undefined && !bounded(c.email, 120)));
  return bad ? 'Un contact est invalide.' : null;
}

/** → an error message or null. Only the keys present are judged: a screen saves its own. */
function spaceInputError(body) {
  if (!isObject(body)) return 'Requête invalide.';
  if (Object.keys(body).some((key) => !['enabled', 'modules', 'heroMediaId', 'giftUrl', 'bookUrl', 'contacts'].includes(key))) return 'Champ inconnu.';
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return 'Préciser si l’espace est dans l’application.';
  if (body.modules !== undefined) {
    const error = modulesInputError(body.modules);
    if (error) return error;
  }
  if (body.heroMediaId !== undefined && body.heroMediaId !== null && !(Number.isInteger(body.heroMediaId) && body.heroMediaId > 0)) return 'La photo est invalide.';
  for (const key of ['giftUrl', 'bookUrl']) {
    if (body[key] !== undefined && body[key] !== null && body[key] !== '' && !isUrl(body[key])) return 'L’adresse doit commencer par https://.';
  }
  if (body.contacts !== undefined) return contactsError(body.contacts);
  return null;
}

function buildBathAdminController({
  bathSpaces, sessionLinks, access, guestHost, mediaPath, mediaExists, sendConfirmation, now,
}) {
  const view = (space) => ({
    resourceId: space.resourceId,
    name: space.name,
    enabled: space.enabled,
    modules: readModules(space.modules).map((m) => ({ ...m, label: MODULES.find((x) => x.key === m.key).label.fr })),
    heroMediaId: space.heroMediaId,
    heroUrl: space.heroMediaId && mediaPath(space.heroMediaId) ? `/uploads/${mediaPath(space.heroMediaId)}` : null,
    giftUrl: space.giftUrl,
    bookUrl: space.bookUrl,
    contacts: space.contacts,
    bookletPages: bathSpaces().publishedPages(space.resourceId),
  });

  const list = (req, res) => res.json({ spaces: bathSpaces().listAll().map(view) });

  /** specs/guest-app/guest-app-studio-bath-as-lodging.md §4.3 — one space, the shape of an entry of the list. */
  function one(req, res) {
    const id = idOf(req.params.resourceId);
    const space = id ? bathSpaces().get(id) : null;
    return space ? res.json({ space: view(space) }) : res.status(404).json({ error: 'Ressource introuvable' });
  }

  function write(req, res) {
    const id = idOf(req.params.resourceId);
    if (!id || !bathSpaces().exists(id)) return res.status(404).json({ error: 'Ressource introuvable' });
    const error = spaceInputError(req.body);
    if (error) return res.status(400).json({ error });
    if (req.body.heroMediaId && !mediaExists(req.body.heroMediaId)) return res.status(400).json({ error: 'Une photo est introuvable.' });
    return res.json({ space: view(bathSpaces().save(id, req.body, now())) });
  }

  /** → { booking, space, host } or { status, error, code? }: why this booking has no link. */
  function eligibility(bookingId) {
    const offer = access();
    const booking = offer ? offer.sessionOf(bookingId) : null;
    if (!booking) return { status: 404, error: 'Séance introuvable.', code: 'NOT_FOUND' };
    const space = bathSpaces().findEnabled(booking.resourceId);
    if (!space) return { status: 409, error: 'Cette ressource n’est pas dans l’application Mon bain.', code: 'SPACE_OFF' };
    const host = guestHost();
    if (!host) return { status: 409, error: MISSING_APP_ADDRESS, code: 'NO_HOST' };
    return { booking, space, host };
  }

  async function linkView(host, link) {
    const url = sessionLinkUrl(host, link.token);
    return { url, qrDataUri: await QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }), createdAt: link.createdAt };
  }

  const guestLink = (write2) => async (req, res, next) => {
    const id = idOf(req.params.id);
    if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
    const eligible = eligibility(id);
    if (eligible.error) return res.status(eligible.status).json({ error: eligible.error, code: eligible.code });
    try {
      const regenerate = write2 && req.body && req.body.regenerate === true;
      const link = regenerate ? sessionLinks().regenerate(id, now()) : sessionLinks().ensure(id, now());
      res.set('Cache-Control', 'no-store');
      return res.json({ ...(await linkView(eligible.host, link)), email: eligible.booking.clientEmail || null });
    } catch (error) {
      return next(error);
    }
  };

  /** The link the confirmation e-mails carry, created on first need; '' while the app is off for the booking's resource. */
  function emailUrl(bookingId) {
    const eligible = eligibility(bookingId);
    return eligible.error ? '' : sessionLinkUrl(eligible.host, sessionLinks().ensure(bookingId, now()).token);
  }

  /** Rule 4 — « Envoyer la confirmation »: template A to the booking's client, on the operator's click. */
  async function sendConfirmationRoute(req, res, next) {
    const id = idOf(req.params.id);
    if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
    const eligible = eligibility(id);
    if (eligible.error && eligible.code === 'NOT_FOUND') return res.status(404).json({ error: eligible.error, code: 'CANCELLED' });
    const to = eligible.booking ? eligible.booking.clientEmail : '';
    if (!to) return res.status(409).json({ error: 'Cette séance n’a pas d’adresse e-mail.', code: 'NO_EMAIL' });
    try {
      const done = await sendConfirmation({ bookingId: id, to });
      if (done && done.skipped === 'disabled') return res.status(409).json({ error: 'Le modèle « Confirmation de séance » est désactivé.', code: 'TEMPLATE_DISABLED' });
      return res.json({ sent: true, email: to });
    } catch (error) {
      return next(error);
    }
  }

  return {
    emailUrl, eligibility, list, one, read: guestLink(false), regenerate: guestLink(true), send: sendConfirmationRoute, write,
  };
}

module.exports = { buildBathAdminController, spaceInputError };
