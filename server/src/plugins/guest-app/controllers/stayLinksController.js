/**
 * The stay link on the operator's side (specs/guest-app/guest-app.md rules 1, 9bis): the SAS « Mon séjour » step and the
 * fiche read it (created the first time it is needed) and regenerate it; the SAS payload and the confirmation / J-7 / J-1
 * e-mails ask for it through `available` and `emailUrl`.
 *
 * `POST /api/reservations/:id/stay-link/send` — « Envoyer par e-mail » (specs/guest-app/guest-app-link-email.md rules 3, 5-7): `{ email }`, or 409 `NO_EMAIL` / `TEMPLATE_DISABLED` / `LINK_REFUSED` / `ENGLISH_MISSING`, 502 `SEND_FAILED` (the same codes as the bath's).
 *
 * `GET /api/guest-app/reservations/:id/stay-link` · `POST …/stay-link/regenerate` — admin and reception (the
 * reception runs the SAS). The link exists only for a live reservation of a lodging in the app, once the
 * guest host is set: otherwise 409 with the reason, and the SAS keeps today's gate step.
 */

const QRCode = require('qrcode');
const sdk = require('../../sdk');
const { isLiveStay } = require('../currentStay');
const { timeLabel } = require('../homeHighlight');
const { stayLinkUrl } = require('../qrPoster');
const { MISSING: MISSING_APP_ADDRESS } = require('../appAddress');
const { answers, sendFailed, shareTextOf } = require('../appLinkSend');

const { computeWindow } = sdk.coreModule('stayWindow');

const DAY = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short',
});

/** « Le lien vaut jusqu’au lun. 9 nov., 12 h. » — the end of the stay window (rule 2). */
const validUntilLabel = (end) => `Le lien vaut jusqu’au ${DAY.format(end)}, ${timeLabel(end, 'fr')}.`;

function buildStayLinksController({
  stayLinks, stays, lodgings, sessions, guestHost, now, sendAppLink, appName = () => null,
}) {
  /** → { stay, host } or { status, error }: why this reservation has no link. */
  function eligibility(reservationId) {
    const stay = stays().byId(reservationId);
    if (!stay) return { status: 404, error: 'Réservation introuvable' };
    if (!isLiveStay(stay)) {
      // A devis is not a stay at all: the fiche keeps no card for it, where a cancelled stay explains itself.
      return {
        status: 409, error: 'Ce séjour n’est pas une réservation en cours : il n’a pas de lien Mon séjour.', ...(stay.kind === 'devis' ? { code: 'NOT_A_STAY' } : {}),
      };
    }
    if (!lodgings().findEnabled(stay.propertyId)) return { status: 409, error: 'Ce logement n’est pas dans l’application clients.' };
    const host = guestHost();
    if (!host) return { status: 409, error: MISSING_APP_ADDRESS };
    return { stay, host };
  }

  async function view({ stay, host }, link) {
    const url = stayLinkUrl(host, link.token);
    const window = computeWindow(stay);
    return {
      url,
      qrDataUri: await QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }),
      createdAt: link.createdAt,
      shareText: shareTextOf('stay', appName),
      email: stayLinks().clientEmail(stay.id) || null,
      ...(window ? { validUntil: window.end.toISOString(), validUntilLabel: validUntilLabel(window.end) } : {}),
    };
  }

  const reservationIdOf = (req) => {
    const id = Number(req.params.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  const handle = (write) => async (req, res, next) => {
    const id = reservationIdOf(req);
    if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
    const eligible = eligibility(id);
    if (eligible.error) return res.status(eligible.status).json({ error: eligible.error, ...(eligible.code ? { code: eligible.code } : {}) });
    try {
      const link = write ? stayLinks().regenerate(id, now()) : stayLinks().ensure(id, now());
      // D28, rule 54 — the lookup sessions of the stay end with its link: the operator's one way to close the stay.
      if (write) sessions().endLookupSessions(id);
      res.set('Cache-Control', 'no-store');
      return res.json(await view(eligible, link));
    } catch (error) {
      return next(error);
    }
  };

  /** Rule 5 — the link mail to the stay's client, on the operator's click; the link is the one the QR shows now. */
  async function send(req, res, next) {
    const id = reservationIdOf(req);
    if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
    const eligible = eligibility(id);
    if (eligible.error) return res.status(eligible.status).json({ error: eligible.error, code: 'LINK_REFUSED' });
    const to = stayLinks().clientEmail(id);
    if (!to) return res.status(409).json(answers.noEmail);
    try {
      const appUrl = stayLinkUrl(eligible.host, stayLinks().ensure(id, now()).token);
      const done = await sendAppLink({ reservationId: id, appUrl });
      if (done.sent) return res.json({ email: to });
      if (done.reason === 'no-template') return res.status(409).json(answers.templateDisabled);
      if (done.reason === 'ENGLISH_VERSION_MISSING') return res.status(409).json(answers.englishMissing);
      if (done.reason === 'no-email') return res.status(409).json(answers.noEmail);
      return res.status(502).json(sendFailed(done.reason === 'EMAIL_NOT_CONFIGURED'));
    } catch (error) {
      return next(error);
    }
  }

  /** Rule 9bis (a) — whether the SAS shows « Mon séjour » for this stay. Reads only: the SAS read never writes. */
  const available = (reservationId) => !eligibility(reservationId).error;

  /**
   * Rule 9bis (b) — the link the reminder e-mails carry, created on first need; '' when the stay has none or
   * no e-mail address to receive it (the e-mails then keep the gate link).
   */
  function emailUrl(reservationId) {
    const eligible = eligibility(reservationId);
    if (eligible.error || !stayLinks().clientHasEmail(reservationId)) return '';
    return stayLinkUrl(eligible.host, stayLinks().ensure(reservationId, now()).token);
  }

  /** specs/platforms/airbnb-scheduled-messages.md rule 1 — the stay's current link token (created on first need), or null when the stay has no link. */
  function tokenOf(reservationId) {
    return eligibility(reservationId).error ? null : stayLinks().ensure(reservationId, now()).token;
  }

  return {
    available, emailUrl, tokenOf, read: handle(false), regenerate: handle(true), send,
  };
}

module.exports = { buildStayLinksController, validUntilLabel };
