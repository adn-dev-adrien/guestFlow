/**
 * MomentClockProvider — where the evening and the weekend start, as the catalogue and the pricing read them
 * (specs/options/option-day-evening-prices.md rule 3). The clock belongs to an hourly resource, which a plugin owns: the plugin
 * declares it at boot (`ctx.momentClock(provider)`), the catalogue and the pricing — below the plugin host — only call `momentAt`.
 *
 * Contract: `provider.momentOf({ resourceId, date, time })` → `{ band: 'day' | 'evening', period: 'week' | 'weekend' }` or null;
 * `resourceId` null asks for the default clock (the only hourly resource). No provider (plugin off), a provider that is not live,
 * a throwing or malformed answer: null — the caller prices at « Journée · Semaine » (rule 7).
 */
let declared = null;

function setMomentClock(provider, { isLive = () => true } = {}) {
  if (provider === null) { declared = null; return; }
  if (!provider || typeof provider.momentOf !== 'function') throw new Error('a moment clock provider needs "momentOf"');
  declared = { provider, isLive };
}

const BANDS = ['day', 'evening'];
const PERIODS = ['week', 'weekend'];

function momentAt({ resourceId = null, date, time }) {
  if (!declared || !declared.isLive()) return null;
  try {
    const answer = declared.provider.momentOf({ resourceId: resourceId == null ? null : Number(resourceId), date, time });
    return answer && BANDS.includes(answer.band) && PERIODS.includes(answer.period) ? { band: answer.band, period: answer.period } : null;
  } catch { return null; }
}

const isDeclared = () => Boolean(declared && declared.isLive());

module.exports = { setMomentClock, momentAt, isDeclared };
