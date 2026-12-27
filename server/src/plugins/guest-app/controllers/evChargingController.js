/**
 * The garage socket's routes (specs/guest-app/guest-app-ev-charging.md §4.3). Thin: parse → `evCharging` → JSON.
 *
 *   GET /public/v1/guest/ev-charging       the stay's view: price, the charge in progress, the finished ones
 *   GET /api/guest-app/ev-charging         the operator's view: the payer now, who may be billed, the plug-in session
 *   PUT /api/guest-app/ev-charging/payer   `{ reservationId | null, fromSession? }` — rules 5-11, 13c; answers `{ billed, line?, flag?, notes, summary }`
 */

const sdk = require('../../sdk');
const { languageOf } = require('../language');

const publicHttp = sdk.coreModule('publicHttp');

function buildEvChargingController({ evCharging, evSessions }) {
  const readGuest = (req, res) => {
    const view = evCharging().guestView(req.guest.stay, languageOf(req, req.guest.stay));
    if (!view) return res.status(404).json({ error: { code: 'EV_NOT_CONFIGURED', message: 'Not available' } });
    return publicHttp.ok(res, view);
  };

  const readOperator = (req, res) => {
    evSessions().observe();
    return res.json(evCharging().operatorView(evSessions().view()));
  };

  const setPayer = (req, res) => {
    const { reservationId = null, fromSession = false } = req.body || {};
    const validId = reservationId === null || (Number.isInteger(reservationId) && reservationId > 0);
    if (!validId || typeof fromSession !== 'boolean') return res.status(400).json({ error: 'Payeur invalide.', code: 'INVALID_PAYER' });
    const outcome = evCharging().setPayer({ reservationId, fromSession, by: req.user ? req.user.id : null });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.message, code: outcome.code });
    evSessions().observe();
    return res.json({
      billed: outcome.billed,
      ...(outcome.line ? { line: outcome.line } : {}),
      ...(outcome.flag ? { flag: outcome.flag } : {}),
      notes: outcome.notes || [],
      summary: outcome.summary || null,
    });
  };

  return { readGuest, readOperator, setPayer };
}

module.exports = { buildEvChargingController };
