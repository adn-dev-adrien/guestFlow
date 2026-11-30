/**
 * GET /public/v1/booking-requests/challenge and the proof check in front of POST /booking-requests
 * (specs/site/public-request-abuse-and-grouping.md rules 1-5b + the transition edge case).
 *
 * The proof is required once the WordPress plugin has reported a version that solves challenges
 * (`lastSeenPluginVersion` ≥ CHALLENGE_PLUGIN_VERSION, recorded by settings.recordPluginVersion): until
 * then a request without one is accepted, so updating GuestFlow before the site never closes the form.
 * A request that carries a proof has it checked either way.
 */

const sdk = require('../../sdk');
const challenge = require('../challenge');
const store = require('../requestStore');
const settings = require('../settings');

const { ok, failT } = sdk.coreModule('publicHttp');

// The first guestflow-booking release whose drawer solves the challenge.
const CHALLENGE_PLUGIN_VERSION = '1.18.0';
const HOUR_MS = 60 * 60 * 1000;

function versionAtLeast(version, minimum) {
  const a = String(version || '').split('.').map(Number);
  const b = minimum.split('.').map(Number);
  if (a.length !== 3 || a.some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

/**
 * Whether the site's plugin solves challenges, so a request without proof is refused. Sticky (rule
 * 24): once a solving version was seen, a later report of an older one — or a forged header — never
 * switches the proof off again. There is no reset.
 */
function proofEnforced() {
  if (settings.proofEnforcedSince()) return true;
  if (!versionAtLeast(settings.termsSettings().lastSeenPluginVersion, CHALLENGE_PLUGIN_VERSION)) return false;
  settings.markProofEnforced();
  return true;
}

const secret = () => sdk.secrets.getOrCreate(challenge.SECRET_NAME, 32);
const guard = sdk.proofGuard.createProofGuard({ secret });

function rememberPluginVersion(req) {
  const version = req.visitor && req.visitor.pluginVersion;
  if (version && settings.termsSettings().lastSeenPluginVersion !== version) settings.recordPluginVersion(version);
  if (version && versionAtLeast(version, CHALLENGE_PLUGIN_VERSION) && !settings.proofEnforcedSince()) settings.markProofEnforced();
}

function issueChallenge(req, res) {
  const now = Date.now();
  const ipKey = challenge.ipKeyOf(req.visitor && req.visitor.ip);
  // Rule 4 as written, restored by rule 29: the requests the address MADE in the hour raise the
  // difficulty, never the challenges it was handed — a page view costs a guest nothing. A challenge
  // fetched ahead and spent after later sends of the same address is refused (rule 32).
  const difficulty = challenge.difficultyFor({
    addressRequestsLastHour: store.countRecent({ ipKey, windowMs: HOUR_MS, now }),
    requestsLastHour: store.countRecent({ windowMs: HOUR_MS, now }),
  });
  // The drawer asks for one as soon as it opens: the version it reports turns the requirement on.
  rememberPluginVersion(req);
  res.set('Cache-Control', 'no-store');
  return ok(res, challenge.issue({ secret: secret(), ipKey, difficulty, now }));
}

function requireProof(req, res, next, { always = false } = {}) {
  const body = req.body || {};
  const ipKey = challenge.ipKeyOf(req.visitor && req.visitor.ip);
  const carriesProof = body.challenge !== undefined || body.nonce !== undefined;
  if (!carriesProof) {
    if (always || proofEnforced()) {
      return failT(res, req, 403, 'CHALLENGE_INVALID', 'challengeMissing', [{ field: 'challenge', issue: 'missing' }]);
    }
    store.logRequest(ipKey);
    return next();
  }
  // One judgment for every form of the site (SDK `proofGuard`): signed for this address, solved, spent once across them all, difficulty still covering what the address owes, then logged.
  // An old challenge fetched ahead is refused `tooEasy` (and stays spent): the drawer fetches a fresh one and retries once.
  const verdict = guard.check({ body, ip: req.visitor && req.visitor.ip });
  if (!verdict.ok) return failT(res, req, 403, 'CHALLENGE_INVALID', 'challengeInvalid', [{ field: 'challenge', issue: verdict.issue }]);
  return next();
}

// specs/site/site-welcome-badges-groups-contact.md rule 29 — only a connector that solves challenges (1.29.0+) ships the
// contact form, so its route never waits for the « proof enforced » latch: a message without proof is always refused.
const requireProofAlways = (req, res, next) => requireProof(req, res, next, { always: true });

module.exports = { issueChallenge, requireProof, requireProofAlways, proofEnforced, versionAtLeast, CHALLENGE_PLUGIN_VERSION };
