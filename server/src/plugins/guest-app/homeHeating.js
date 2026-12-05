/**
 * The bedroom heating of the guest's « Domotique » page (specs/guest-app/guest-app-heating-control.md rules 1-3, 6-7,
 * 15-17, 19). Pure: per room item, the heating it is paired with, the readings and the room sensor's hourly series in;
 * `null` (a plain room) or `{ pilotable, on, setpoint, state, stateLabel, statusLine, editable, curve }` out. Pilotable,
 * state, labels, the setpoint's formatting and the curve's scaling are decided here — the client renders them.
 */

const { rolesOf, fits, heatingIdOf } = require('./homeRoles');

const HOUR = 60 * 60 * 1000;
const SETPOINT = Object.freeze({ min: 17, max: 22, step: 0.5, fallback: 20 });
const CURVE_HOURS = 10;
/** An hourly bucket still counts while it is at most this old: the house sends the series once an hour. */
const CURVE_SLACK_HOURS = 12;

const WORDS = Object.freeze({
  fr: {
    states: { heat: 'Chauffe', reached: 'À température', frost: 'Hors gel', window: 'Fenêtre ouverte', host: 'Réglé par l’hôte' },
    lines: {
      heat: (v) => `Chauffe jusqu’à ${v} °C`,
      reached: (v) => `${v} °C atteints`,
      frost: 'Hors gel',
      window: 'Fenêtre ouverte',
      host: 'Réglé par l’hôte',
    },
  },
  en: {
    states: { heat: 'Heating', reached: 'At temperature', frost: 'Frost protection', window: 'Window open', host: 'Set by the host' },
    lines: {
      heat: (v) => `Heating to ${v} °C`,
      reached: (v) => `${v} °C reached`,
      frost: 'Frost protection',
      window: 'Window open',
      host: 'Set by the host',
    },
  },
});

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isTrue = (v) => v === true || v === 'true' || v === 1;
const inRange = (v) => isNumber(v) && v >= SETPOINT.min && v <= SETPOINT.max;
const halves = (v) => Math.round(v / SETPOINT.step) * SETPOINT.step;

/** The hourly means of the room's temperature that the curve draws: the last 10, none older than the slack. */
function recentBuckets(series, now) {
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  return (series ? series.buckets : [])
    .filter((b) => isNumber(b.value) && Date.parse(b.time) >= end - CURVE_SLACK_HOURS * HOUR && Date.parse(b.time) < end + HOUR)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(-CURVE_HOURS)
    .map((b) => b.value);
}

/**
 * Rule 19 — the smoothed curve: `points` are the hourly means then the current reading, `setpointY` the dashed line;
 * both scaled 0 (bottom) to 1 (top) on one shared range, padded so the line never touches the edges. Under 2 points: null.
 */
function curveOf({ hourly, current, setpoint, on, number, lang }) {
  const values = current === null ? hourly : [...hourly, current];
  if (values.length < 2) return null;
  const drawn = on ? [...values, setpoint] : values;
  const lo = Math.min(...drawn);
  const hi = Math.max(...drawn);
  const half = Math.max((hi - lo) / 2, 1) * 1.1;
  const mid = (lo + hi) / 2;
  const y = (v) => Number(((v - (mid - half)) / (2 * half)).toFixed(3));
  return {
    points: values.map(y),
    setpointY: on ? y(setpoint) : null,
    min: number(Math.min(...values), 0.1, lang),
    max: number(Math.max(...values), 0.1, lang),
  };
}

/**
 * `{ items, byId, readingOf, seriesOf, now, lang, number, fresh, clockAt }` → `Map(item.id → heating)`.
 * `readingOf(equipmentId, alias)` / `seriesOf(equipmentId, alias)` look the house's data up; `number(v, step, lang)` and
 * `fresh(reading)` are the view's formatting and freshness rules; `clockAt` is the house's last poll as « 18:42 », or null.
 */
function buildHeatings({
  items, byId, readingOf, seriesOf, now, lang, number, fresh, clockAt,
}) {
  const words = WORDS[lang] || WORDS.fr;
  const paired = items.map((item) => {
    const heatingId = heatingIdOf(item);
    const entry = heatingId ? byId.get(heatingId) : null;
    return entry && !entry.goneAt && fits('heating', entry) ? { item, heatingId, roles: rolesOf('heating', entry) } : null;
  });
  const flag = (h, role) => (h.roles[role] ? readingOf(h.heatingId, h.roles[role]) : null);

  // Rules 1-2 — lodging-wide, until departure: one heating pre-heated for the stay opens every entrusted room.
  const open = paired.some((h) => h && isTrue((flag(h, 'preheated') || {}).value));
  const out = new Map();
  if (!open) return out;

  paired.filter(Boolean).forEach((h) => {
    const mode = flag(h, 'mode');
    const guestSetpoint = flag(h, 'setpoint');
    const target = flag(h, 'target');
    const ownerMode = flag(h, 'ownerMode');
    const cut = flag(h, 'cut');
    const relay = flag(h, 'heating');

    // Rule 7 — an untouched room is on, at the recipe's comfort temperature (the heating's own target).
    const on = !(mode && typeof mode.value === 'string' && mode.value.toLowerCase() === 'frost');
    const host = Boolean(ownerMode && typeof ownerMode.value === 'string' && ownerMode.value.trim() && ownerMode.value.toLowerCase() !== 'auto');
    // Rules 6-7 — the guest's wish (comfort at a setpoint) when there is one for this stay, else what the room is aiming at.
    const wished = mode && typeof mode.value === 'string' && mode.value.toLowerCase() === 'comfort' && guestSetpoint && inRange(guestSetpoint.value);
    const targetValue = target && inRange(target.value) ? halves(target.value) : null;
    const setpointValue = wished ? halves(guestSetpoint.value) : (targetValue ?? SETPOINT.fallback);

    let state = 'reached';
    if (host) state = 'host';
    else if (cut && cut.value === 'window') state = 'window';
    else if (!on) state = 'frost';
    else if (relay && isTrue(relay.value)) state = 'heat';

    const sensor = byId.get(h.item.equipmentId);
    const roomRoles = sensor ? rolesOf('rooms', sensor) : {};
    const temperature = roomRoles.temperature ? readingOf(h.item.equipmentId, roomRoles.temperature) : null;
    const current = temperature && isNumber(temperature.value) && fresh(temperature) !== 'unavailable' ? temperature.value : null;
    const formatted = number(setpointValue, 0.1, lang);
    const line = words.lines[state];

    out.set(h.item.id, {
      pilotable: true,
      on,
      setpoint: formatted,
      setpointValue,
      min: SETPOINT.min,
      max: SETPOINT.max,
      step: SETPOINT.step,
      state,
      stateLabel: words.states[state],
      statusLine: typeof line === 'function' ? line(formatted) : line,
      editable: state !== 'host' && state !== 'window',
      at: clockAt,
      curve: roomRoles.temperature
        ? curveOf({
          hourly: recentBuckets(seriesOf(h.item.equipmentId, roomRoles.temperature), now),
          current,
          setpoint: setpointValue,
          on,
          number,
          lang,
        })
        : null,
    });
  });
  return out;
}

module.exports = { buildHeatings, SETPOINT };
