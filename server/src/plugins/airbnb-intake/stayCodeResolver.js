/**
 * The stay a confirmation code names, for the guest app's `/a/<code>` link (specs/platforms/airbnb-scheduled-messages.md rules 1-3, §4.1).
 * `resolve` is a lookup by booking number among non-cancelled Airbnb reservations; `refresh` is one mail pass, at most once per
 * `minGapMs` whatever the codes asked for.
 *
 * deps: `findByCode(code)` → `[{ id, kind, platform, cancelledAt }]`; `runPass()` → promise of the plugin's single-flight mail pass.
 */

const CODE_RE = /^[A-Z0-9]{10}$/;
const isAirbnb = (platform) => /airbnb/.test(String(platform || '').toLowerCase().replace(/[^a-z]/g, ''));

function createStayCodeResolver({
  findByCode, runPass, log = () => {}, now = Date.now, minGapMs = 5 * 60 * 1000,
}) {
  let lastRefreshAt = null;
  return {
    resolve(code) {
      if (!CODE_RE.test(String(code))) return null;
      const row = findByCode(String(code)).find((r) => r.kind === 'reservation' && !r.cancelledAt && isAirbnb(r.platform));
      return row ? row.id : null;
    },
    async refresh() {
      const at = now();
      if (lastRefreshAt !== null && at - lastRefreshAt < minGapMs) return;
      lastRefreshAt = at;
      try {
        await runPass();
      } catch (err) {
        log(`stay code refresh failed: ${err.message}`);
      }
    },
  };
}

module.exports = { createStayCodeResolver, CODE_RE };
