/**
 * The bedroom heating of the guest's « Domotique » page (specs/guest-app/guest-app-heating-control.md rules 1-3, 6-7,
 * 15-17, 19, 21). Pure: per room item, the heating it is paired with, the readings and the room sensor's hourly series in;
 * `null` (a plain room) or `{ pilotable, on, setpoint, state, stateLabel, statusLine, editable, curve }` out. Pilotable,
 * state, labels, the setpoint's formatting and the curve's scaling are decided here — the client renders them.
 */

const sdk = require('../sdk');
const { rolesOf, fits, heatingIdOf } = require('./homeRoles');

const { computeWindow } = sdk.coreModule('stayWindow');

const HOUR = 60 * 60 * 1000;
const SETPOINT = Object.freeze({ min: 17, max: 22, step: 0.5, fallback: 20 });
const CURVE_HOURS = 10;
/** An hourly bucket still counts while it is at most this old: the house sends the series once an hour. */
const CURVE_SLACK_HOURS = 12;
const TICK_STEPS = [0.5, 1, 2, 5];
const MAX_TICKS = 4;
const TICK_EDGE = 0.15;
const TICK_SETPOINT_GAP = 0.08;

const WORDS = Object.freeze({
  fr: {
    states: { heat: 'Chauffe', reached: 'À température', frost: 'Hors gel', window: 'Fenêtre ouverte', host: 'Réglé par l’hôte' },
    now: 'Maintenant',
    thisHour: 'cette heure-ci',
    ago: (n) => `il y a ${n} h`,
    hour: (h) => `${h} h`,
    setpoint: (v) => `Consigne ${v}°`,
  },
  en: {
    states: { heat: 'Heating', reached: 'At temperature', frost: 'Frost protection', window: 'Window open', host: 'Set by the host' },
    now: 'Now',
    thisHour: 'this hour',
    ago: (n) => `${n} h ago`,
    hour: (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`,
    setpoint: (v) => `Setpoint ${v}°`,
  },
});

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isTrue = (v) => v === true || v === 'true' || v === 1;
const inRange = (v) => isNumber(v) && v >= SETPOINT.min && v <= SETPOINT.max;
const halves = (v) => Math.round(v / SETPOINT.step) * SETPOINT.step;

/** Rule 11 — the instant the stay arrives, the stamp a wish of this stay carries; null without a stay. */
function arrivalOf(stay) {
  const window = stay ? computeWindow(stay) : null;
  return window ? window.checkIn : null;
}

/** Rule 11 — the guest's wish `{ mode, setpoint }` of THIS stay, else null: a stamp of another stay is no wish. */
function wishOf({ stamp, mode, setpoint, arrival }) {
  if (!arrival || !stamp || typeof stamp.value !== 'string' || Date.parse(stamp.value) !== arrival.getTime()) return null;
  return {
    mode: mode && typeof mode.value === 'string' ? mode.value.toLowerCase() : null,
    setpoint: setpoint ? setpoint.value : null,
  };
}

/** The hourly means of the room's temperature that the curve draws: the last 10, none older than the slack. */
function recentBuckets(series, now) {
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  return (series ? series.buckets : [])
    .filter((b) => isNumber(b.value) && Date.parse(b.time) >= end - CURVE_SLACK_HOURS * HOUR && Date.parse(b.time) < end + HOUR)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(-CURVE_HOURS)
    .map((b) => ({ time: b.time, value: b.value }));
}

/** The hour of an instant on the house's wall clock (Europe/Paris), 0-23. */
function parisHour(iso) {
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return Number(parts.find((p) => p.type === 'hour').value);
}

/** Rule 21 — at most 4 round marks inside the drawn range, 0,15 °C clear of its edges, none within 0,08 of the setpoint. */
function ticksOf({ bottom, top, y, setpoint, on, number, lang }) {
  let marks = [];
  for (const step of TICK_STEPS) {
    const found = [];
    for (let k = Math.ceil((bottom + TICK_EDGE) / step - 1e-9); k * step <= top - TICK_EDGE + 1e-9; k += 1) found.push(Math.round(k * step * 10) / 10);
    if (found.length <= MAX_TICKS) { marks = found; break; }
  }
  if (on) marks = marks.filter((v) => Math.abs(y(v) - y(setpoint)) >= TICK_SETPOINT_GAP);
  return marks.map((v) => ({ y: y(v), label: `${number(v, 0.5, lang)}°` }));
}

/**
 * Rules 19, 21 — the smoothed curve: `points` are the hourly means then the current reading, `setpointY` the dashed line;
 * both scaled 0 (bottom) to 1 (top) on one shared range, padded so the line never touches the edges. `readings` says each
 * point in words, `ticks` the degree marks. Under 2 points: null.
 */
function curveOf({
  hourly, current, setpoint, on, number, lang, now, clockAt,
}) {
  const words = WORDS[lang] || WORDS.fr;
  const values = [...hourly.map((b) => b.value), ...(current === null ? [] : [current])];
  if (values.length < 2) return null;
  const drawn = on ? [...values, setpoint] : values;
  const lo = Math.min(...drawn);
  const hi = Math.max(...drawn);
  const half = Math.max((hi - lo) / 2, 1) * 1.1;
  const mid = (lo + hi) / 2;
  const y = (v) => Number(((v - (mid - half)) / (2 * half)).toFixed(3));
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  const readings = hourly.map((b) => {
    const hoursAgo = Math.round((end - Date.parse(b.time)) / HOUR);
    return {
      value: `${number(b.value, 0.1, lang)}°`,
      at: words.hour(parisHour(b.time)),
      ago: hoursAgo > 0 ? words.ago(hoursAgo) : words.thisHour,
    };
  });
  if (current !== null) {
    readings.push({ value: `${number(current, 0.1, lang)}°`, at: clockAt ? `${words.now} · ${clockAt}` : words.now, ago: '' });
  }
  return {
    points: values.map(y),
    readings,
    ticks: ticksOf({ bottom: mid - half, top: mid + half, y, setpoint, on, number, lang }),
    setpointY: on ? y(setpoint) : null,
    setpointLabel: on ? words.setpoint(number(setpoint, 0.5, lang)) : null,
    min: number(Math.min(...values), 0.1, lang),
    max: number(Math.max(...values), 0.1, lang),
  };
}

/**
 * `{ items, byId, readingOf, seriesOf, now, lang, number, fresh, clockAt, stay, confirmed }` → `Map(item.id → heating)`.
 * `readingOf(equipmentId, alias)` / `seriesOf(equipmentId, alias)` look the house's data up; `number(v, step, lang)` and
 * `fresh(reading)` are the view's formatting and freshness rules; `clockAt` is the house's last poll as « 18:42 », or null.
 * `stay` is the guest's stay (its wish counts only when stamped with its arrival); `confirmed` are the heating commands
 * the house answered `done`, `{ equipmentId, mode, setpoint, answeredAt }` (rule 11).
 */
function buildHeatings({
  items, byId, readingOf, seriesOf, now, lang, number, fresh, clockAt, stay = null, confirmed = [], demo = null,
}) {
  const words = WORDS[lang] || WORDS.fr;
  const paired = items.map((item) => {
    const heatingId = heatingIdOf(item);
    const entry = heatingId ? byId.get(heatingId) : null;
    return entry && !entry.goneAt && fits('heating', entry) ? { item, heatingId, roles: rolesOf('heating', entry) } : null;
  });
  // Rule 11 — a heating reading is judged like every other: unavailable (not updated for 6 h) is no reading.
  const flag = (h, role) => {
    const reading = h.roles[role] ? readingOf(h.heatingId, h.roles[role]) : null;
    return reading && fresh(reading) !== 'unavailable' ? reading : null;
  };
  const arrival = arrivalOf(stay);

  // Rules 1-2 — lodging-wide, until departure: one heating pre-heated for the stay opens every entrusted room.
  const open = demo ? paired.some(Boolean) : paired.some((h) => h && isTrue((flag(h, 'preheated') || {}).value));
  const out = new Map();
  if (!open) return out;

  paired.filter(Boolean).forEach((h) => {
    const sensor = byId.get(h.item.equipmentId);
    const roomRoles = sensor ? rolesOf('rooms', sensor) : {};
    const temperature = roomRoles.temperature ? readingOf(h.item.equipmentId, roomRoles.temperature) : null;
    const current = temperature && isNumber(temperature.value) && fresh(temperature) !== 'unavailable' ? temperature.value : null;

    let on;
    let setpointValue;
    let state;
    if (demo) {
      // Rules 21-22 — the demo's own state: never the house's mode, the host's pill or the window.
      const mine = demo.find((d) => d.equipmentId === h.heatingId);
      on = !(mine && mine.mode === 'frost');
      setpointValue = mine && inRange(mine.setpoint) ? halves(mine.setpoint) : SETPOINT.fallback;
      if (!on) state = 'frost';
      else state = current !== null && current < setpointValue ? 'heat' : 'reached';
    } else {
      const modeReading = flag(h, 'mode');
      const target = flag(h, 'target');
      const ownerMode = flag(h, 'ownerMode');
      const cut = flag(h, 'cut');
      const relay = flag(h, 'heating');

      // Rule 11 — what the guest asked in this stay; the house's confirmed order stands until a newer reading.
      let wish = wishOf({ stamp: flag(h, 'stay'), mode: modeReading, setpoint: flag(h, 'setpoint'), arrival });
      const done = confirmed.find((c) => c.equipmentId === h.heatingId);
      const measured = h.roles.mode ? readingOf(h.heatingId, h.roles.mode) : null;
      if (done && (!measured || Date.parse(done.answeredAt) > Date.parse(measured.measuredAt))) {
        wish = { mode: done.mode, setpoint: done.setpoint };
      }

      // Rule 7 — an untouched room is on, at the recipe's comfort temperature (the heating's own target).
      on = !(wish && wish.mode === 'frost');
      const host = Boolean(ownerMode && typeof ownerMode.value === 'string' && ownerMode.value.trim() && ownerMode.value.toLowerCase() !== 'auto');
      // Rules 6-7 — the guest's wish (comfort at a setpoint) when there is one for this stay, else what the room is aiming at.
      const wished = wish && wish.mode === 'comfort' && inRange(wish.setpoint);
      const targetValue = target && inRange(target.value) ? halves(target.value) : null;
      setpointValue = wished ? halves(wish.setpoint) : (targetValue ?? SETPOINT.fallback);

      state = 'reached';
      if (host) state = 'host';
      else if (cut && cut.value === 'window') state = 'window';
      else if (!on) state = 'frost';
      else if (relay && isTrue(relay.value)) state = 'heat';
    }

    const formatted = number(setpointValue, 0.1, lang);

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
      statusLine: words.states[state],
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
          now,
          clockAt,
        })
        : null,
    });
  });
  return out;
}

module.exports = { buildHeatings, curveOf, arrivalOf, SETPOINT };
