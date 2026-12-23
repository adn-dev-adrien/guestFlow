/**
 * The plugin's HTTP surface (specs/platforms/booking-extranet-intake.md §4.4).
 *
 * `publicRouter` is the one door that is not behind a session: it authenticates itself with the secret the
 * userscript carries, in constant time, and answers 401 without detail on a mismatch. It reads nothing and
 * writes nothing before the secret is verified, and it never logs the page.
 */

const sdk = require('../sdk');

const { secretMatches, MAX_PAGE_BYTES, REQUESTS_PER_MINUTE } = sdk.pageIntake;

const isId = (value) => (typeof value === 'string' || typeof value === 'number') && Boolean(value);
const accept = (body) => (typeof body.text !== 'string' || !isId(body.hotelId) || !isId(body.resId)
  ? null
  : { hotelId: String(body.hotelId), resId: String(body.resId), text: body.text });

const publicRouter = (options) => sdk.pageIntake.publicRouter({ ...options, header: 'X-Booking-Intake-Key', accept });

function adminRouter({ service, pending, dismissFiche, intakeLog, userscript, createSecret, regenerateSecret }) {
  const router = sdk.pageIntake.secretRouter({ userscript, createSecret, regenerateSecret });
  router.get('/pending', (req, res) => res.json(pending()));
  router.post('/pending/:reservationId/dismiss', (req, res) => {
    const reservationId = Number(req.params.reservationId);
    if (!/^[1-9]\d*$/.test(req.params.reservationId) || !Number.isSafeInteger(reservationId)) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!dismissFiche(reservationId)) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json({ ok: true });
  });
  router.get('/intakes', (req, res) => res.json(intakeLog(req.query.limit)));
  router.get('/reservation/:reservationId', (req, res) => res.json({ intake: service().blockFor(Number(req.params.reservationId)) }));
  router.post('/:id/apply', (req, res) => {
    const result = service().applyProposal(Number(req.params.id));
    res.status(result.status === 'error' ? 400 : 200).json(result);
  });
  router.post('/:id/ignore', (req, res) => {
    const result = service().ignoreProposal(Number(req.params.id));
    return result.status === 200 ? res.json({ ok: true }) : res.status(result.status).json({ error: result.error });
  });
  router.post('/:id/hide', (req, res) => { service().hide(Number(req.params.id)); res.json({ ok: true }); });
  return router;
}

module.exports = { publicRouter, adminRouter, secretMatches, MAX_PAGE_BYTES, REQUESTS_PER_MINUTE };
