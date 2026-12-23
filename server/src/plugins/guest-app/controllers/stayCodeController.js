/**
 * `POST /public/v1/guest/stay-code` — the guest app's `/a/<code>` link (specs/platforms/airbnb-scheduled-messages.md rules 1-4): a
 * platform's confirmation code opens the stay it names. The guest app knows nothing of the platform: the plugin that declared the
 * stay code resolver answers which stay a code names and reads the platform's mails when it has not met the code yet.
 *
 * `{ code }` → `{ stayToken }` (the stay's current link, which the app opens like `/s/<token>`);
 * a malformed code, or no resolver, answers 404 `CODE_NOT_FOUND` like any unknown code; a well-formed code no stay names, even after a
 * mail pass, or a stay with no link (lodging off), answers 404 `STAY_PENDING` (« Votre séjour se prépare »), so no live code is told apart.
 */

const crypto = require('crypto');
const publicHttp = require('../../sdk').coreModule('publicHttp');
const { fail, refusal } = require('../refusals');

const CODE_RE = /^[A-Z0-9]{10}$/;

function buildStayCodeController({ resolver, links, log = () => {} }) {
  const unknownCode = (res) => fail(res, refusal(404, 'CODE_NOT_FOUND', 'unknownCode'));

  async function open(req, res, next) {
    try {
      const code = req.body && typeof req.body.code === 'string' ? req.body.code : '';
      const provider = CODE_RE.test(code) ? resolver() : null;
      if (!provider) return unknownCode(res);
      log(`stay code ${crypto.createHash('sha256').update(code).digest('hex').slice(0, 8)}`);
      let reservationId = provider.resolve(code);
      if (reservationId == null) {
        await provider.refresh();
        reservationId = provider.resolve(code);
      }
      const token = reservationId == null ? null : links.tokenOf(reservationId);
      // A stay with no link answers like a code not read yet: a live code is never told apart from an unknown one.
      return token ? publicHttp.ok(res, { stayToken: token }) : fail(res, refusal(404, 'STAY_PENDING', 'stayPending'));
    } catch (err) {
      return next(err);
    }
  }

  return { open };
}

module.exports = { buildStayCodeController };
