/**
 * Web Push fan-out (specs/guest-app/pwa-push-notifications.md §3.3 + §3.4).
 *
 * `sendToPref(prefKey, payload)` pushes `payload` to every (user, device) subscription whose user has the
 * `prefKey` preference ON. `sendToUser(userId, payload)` pushes to all of one user's own devices,
 * ignoring preferences — used by the "send a test notification" action. Dead endpoints (404/410) are
 * pruned. The whole operation is fully isolated: it NEVER throws — a misconfigured VAPID, a missing
 * subscription, or a browser-endpoint error can't propagate to the caller (iCal sync / booking /
 * scheduled tick stay intact). This is a correctness guarantee, covered by tests. Each send is bounded by
 * `sendTimeoutMs` (rule 14): a push endpoint that never answers counts as failed instead of holding the
 * caller, which may be awaiting it inside a guarded pass (payment poll, Qonto webhook, Neat pass).
 *
 * Injectable (`webpush` / `model` / `vapid` / `logger` / `sendTimeoutMs`) for unit tests.
 */

const https = require('https');
const realWebpush = require('web-push');
const realModel = require('../models/pushSubscriptionsModel');
const realVapid = require('../../settings/utils/vapid');
const { guardedLookup } = require('../../calendar/utils/safeFeedFetch');

const SEND_TIMEOUT_MS = 10_000;

// Rule 15: a name is judged where it is dialled, the iCal dev switch not applying.
const pushAgent = new https.Agent({ lookup: guardedLookup({ env: {} }) });

// web-push's `timeout` is an idle-socket timeout: a peer that trickles bytes would keep it alive, so the
// send is also raced against the same bound.
function boundedSend(webpush, subscription, body, timeoutMs) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`push send timeout after ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([webpush.sendNotification(subscription, body, { timeout: timeoutMs, agent: pushAgent }), deadline])
    .finally(() => clearTimeout(timer));
}

function buildPushService({
  webpush = realWebpush, model = realModel, vapid = realVapid, logger = console, sendTimeoutMs = SEND_TIMEOUT_MS,
} = {}) {
  // Push `payload` (an object → JSON) to the given subscriptions. Prunes 404/410, counts transient
  // failures, never throws. Resolves to `{ sent, pruned, failed }`.
  async function sendToSubscriptions(subs, payload) {
    const body = JSON.stringify(payload || {});
    let sent = 0;
    let pruned = 0;
    let failed = 0;
    await Promise.all(subs.map(async (s) => {
      const subscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
      try {
        await boundedSend(webpush, subscription, body, sendTimeoutMs);
        sent += 1;
      } catch (err) {
        const code = err && (err.statusCode || err.status);
        if (code === 404 || code === 410) {
          try { model.removeByEndpoint(s.endpoint); pruned += 1; } catch { /* ignore */ }
        } else {
          failed += 1;
          // Include the push service's reason body — e.g. a `403 BadJwtToken` from Apple means the
          // VAPID JWT was rejected (an invalid `sub` subject, see vapid.js), which silently kills every
          // iOS push. Surfacing the reason makes that diagnosable from the logs.
          const reason = err && err.body ? String(err.body).replace(/\s+/g, ' ').slice(0, 200) : '';
          logger.warn('[pushService] send failed:', code || (err && err.message) || err, reason);
        }
      }
    }));
    return { sent, pruned, failed };
  }

  // Push `payload` to all subscriptions opted-in for `prefKey`. Resolves to
  // `{ sent, pruned, failed, skipped? }`; never rejects.
  async function sendToPref(prefKey, payload) {
    try {
      if (!vapid.isConfigured()) return { sent: 0, pruned: 0, failed: 0, skipped: 'no_vapid' };
      const subs = model.subscriptionsForPref(prefKey) || [];
      if (subs.length === 0) return { sent: 0, pruned: 0, failed: 0 };
      return await sendToSubscriptions(subs, payload);
    } catch (err) {
      logger.warn('[pushService] sendToPref error:', err && err.message ? err.message : err);
      return { sent: 0, pruned: 0, failed: 0, error: true };
    }
  }

  // Push `payload` to every device of a single user, regardless of preferences (used by the test-push
  // action). Resolves to `{ sent, pruned, failed, skipped? }`; never rejects.
  async function sendToUser(userId, payload) {
    try {
      if (!vapid.isConfigured()) return { sent: 0, pruned: 0, failed: 0, skipped: 'no_vapid' };
      const subs = model.listByUser(userId) || [];
      if (subs.length === 0) return { sent: 0, pruned: 0, failed: 0, skipped: 'no_subscription' };
      return await sendToSubscriptions(subs, payload);
    } catch (err) {
      logger.warn('[pushService] sendToUser error:', err && err.message ? err.message : err);
      return { sent: 0, pruned: 0, failed: 0, error: true };
    }
  }

  return { sendToPref, sendToUser };
}

const defaultService = buildPushService();
defaultService.buildPushService = buildPushService;
defaultService.SEND_TIMEOUT_MS = SEND_TIMEOUT_MS;
defaultService.pushAgent = pushAgent;

module.exports = defaultService;
