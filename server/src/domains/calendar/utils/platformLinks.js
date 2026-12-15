/**
 * Where a platform stay opens on its platform (specs/platforms/ical-date-change-auto-approval.md rules 7-8). A plugin
 * declares, for its platform key, `(reservation) => url | null` through `ctx.platformLinks.provide`; the core asks
 * the provider of the stay's platform and never names a platform itself.
 */

const { registry } = require('../../settings/ports/pluginHost');
const { formatPlatformName } = require('../../catalogue/utils/platformNameFormat');

/** « Booking », « Booking.com », « Gîtes de France » → `booking`, `booking`, `gitesdefrance`. */
function platformKeyOf(platform) {
  return String(formatPlatformName(platform) || '').toLowerCase().replace(/com$/, '');
}

function providerFor(platform) {
  const key = platformKeyOf(platform);
  if (!key || key === 'direct') return null;
  for (const record of registry.all()) {
    if (!registry.isLive(record.id)) continue;
    const found = (record.platformLinks || []).find((entry) => entry.platformKey === key);
    if (found) return found;
  }
  return null;
}

/** The URL opening `reservation` on its platform, or null: no provider, a provider with no answer, or one that fails. */
function linkFor(reservation) {
  const provider = providerFor(reservation && reservation.platform);
  if (!provider) return null;
  try {
    const url = provider.resolve(reservation);
    return typeof url === 'string' && /^https:\/\//.test(url) ? url : null;
  } catch (err) {
    console.error('[platformLinks] provider failed:', err && err.message); // eslint-disable-line no-console
    return null;
  }
}

/** The words of the push for a platform that gave a link: what the operator does there (default « Ouvrir la réservation »). */
function actionLabelFor(platform) {
  const provider = providerFor(platform);
  return (provider && provider.actionLabel) || 'Ouvrir la réservation';
}

/** Rule 8 — the platform updates its amounts itself when its date changes: nothing to update by hand. */
function updatesAmountsItself(platform) {
  const provider = providerFor(platform);
  return Boolean(provider && provider.updatesAmountsItself);
}

module.exports = { platformKeyOf, linkFor, updatesAmountsItself, actionLabelFor };
