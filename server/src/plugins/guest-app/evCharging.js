/**
 * The garage socket billed to a stay (specs/guest-app/guest-app-ev-charging.md). Rules 5-13: who the socket bills, a charge opened at the socket's index
 * with the price frozen, closed into one line of the stay's note. Rules 14-16: the guest's view and the operator's, every figure and phrase the server's.
 *
 * Pure rules (`energyKwh`, `amountCents`) and a factory over injected dependencies: the charges model, the house's data (`ctx.core.homeData()`),
 * the stays in residence, the stay sale, the clock. The socket is read through the house's readings only; nothing here switches it.
 */

const { emailAmount } = require('../sdk').coreModule('emailMoney');
const { number, power, parisTime } = require('./homeView');

const MINUTE = 60 * 1000;
const HOUSE_SILENT_MS = 5 * MINUTE;
const OWNER = 'Votre véhicule';
const ALIASES = Object.freeze({ energy: 'energy', power: 'power', vehicle: 'vehicle' });
const VEHICLE_STATES = Object.freeze(['disconnected', 'connected', 'charging']);
const MAX_PRICE = 2;
const MIN_PRICE = 0.01;

const WORDS = Object.freeze({
  fr: {
    perKwh: (price) => `${price} le kWh`,
    activate: 'Pour recharger votre véhicule, demandez-nous d’activer la prise.',
    since: (at) => `depuis ${at}`,
    readAt: (at) => `Relevé à ${at}`,
    lastReadAt: (at) => `Dernier relevé à ${at}`,
    charging: (kw) => `En charge · ${kw}`,
    connected: 'Branché, en attente',
    disconnected: 'Débranché',
    unknown: 'État inconnu',
    cardTitle: 'Recharge en cours',
    line: (kwh, price) => `Recharge véhicule électrique · ${kwh} kWh × ${price}`,
  },
  en: {
    perKwh: (price) => `${price} per kWh`,
    activate: 'To charge your vehicle, ask us to switch the socket on.',
    since: (at) => `since ${at}`,
    readAt: (at) => `Reading at ${at}`,
    lastReadAt: (at) => `Last reading at ${at}`,
    charging: (kw) => `Charging · ${kw}`,
    connected: 'Plugged in, waiting',
    disconnected: 'Unplugged',
    unknown: 'Unknown',
    cardTitle: 'Charging now',
    line: (kwh, price) => `Electric vehicle charge · ${kwh} kWh × ${price}`,
  },
});

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** A cumulative index in kWh, whatever unit the house reported it in. */
const indexKwh = (value, unit) => (String(unit || '').toLowerCase() === 'wh' ? value / 1000 : value);

/** Rule 8 — `end − start` in kWh, to 0,1 kWh; null when the index went backwards (meter replaced or reset). */
function energyKwh(startIndex, endIndex) {
  const delta = endIndex - startIndex;
  return delta < 0 ? null : Math.round(delta * 10) / 10;
}

const deciOf = (kwh) => Math.round(kwh * 10);

/** Rule 8 — the energy at the price frozen for the charge, to the cent. */
const amountCents = (kwh, priceCents) => Math.round((deciOf(kwh) * priceCents) / 10);

/** The price setting (euros, two decimals) as cents, or null when it is missing or outside 0,01 € to 2,00 €. */
function priceCentsOf(value) {
  const price = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(price)) return null;
  const cents = Math.round(price * 100);
  return cents >= MIN_PRICE * 100 && cents <= MAX_PRICE * 100 && Math.abs(price * 100 - cents) < 1e-6 ? cents : null;
}

/** Rule 12 — the departure SAS refusal, as the SAS answers it. */
const EV_CHARGE_ACTIVE = Object.freeze({
  ok: false,
  status: 409,
  body: { error: 'Une recharge VE est en cours : l’arrêter et la facturer avant le départ.', code: 'EV_CHARGE_ACTIVE' },
});

const fail = (status, code, message) => ({ ok: false, status, code, message });

function createEvCharging({
  charges, homeData, config, residents, stayLabel, sellLine, now = () => new Date(), noteDueLabels = () => [],
}) {
  const T = (lang) => WORDS[lang] || WORDS.fr;
  const eur = (cents, lang) => emailAmount(cents / 100, lang);
  const kwhLabel = (kwh, lang) => `${number(kwh, 0.1, lang)} kWh`;

  /** The socket as the house last said it, or null while nothing is set up. */
  function socket() {
    const cfg = config();
    const data = homeData();
    if (!cfg || !data) return null;
    const entry = data.catalog().find((e) => e.id === cfg.chargerId && !e.goneAt);
    if (!entry) return null;
    const read = data.readings(Object.values(ALIASES).map((alias) => ({ equipmentId: cfg.chargerId, alias })));
    const of = (alias) => read.find((r) => r.alias === alias) || null;
    const energy = of(ALIASES.energy);
    const vehicle = of(ALIASES.vehicle);
    const watts = of(ALIASES.power);
    const { lastPollAt } = data.channel();
    const silent = !lastPollAt || now().getTime() - Date.parse(lastPollAt) > HOUSE_SILENT_MS;
    return {
      chargerId: cfg.chargerId,
      priceCents: cfg.priceCents,
      lastPollAt: lastPollAt || null,
      silent,
      energy: energy && isNumber(energy.value) ? { index: indexKwh(energy.value, energy.unit), unit: energy.unit || 'kWh', readAt: energy.measuredAt } : null,
      vehicle: vehicle && VEHICLE_STATES.includes(vehicle.value) ? vehicle.value : null,
      vehicleReadAt: vehicle ? vehicle.measuredAt : null,
      powerW: watts && isNumber(watts.value) ? (String(watts.unit || '').toLowerCase() === 'kw' ? watts.value * 1000 : watts.value) : null,
    };
  }

  const stateLabel = (s, lang) => {
    const w = T(lang);
    if (!s || !s.vehicle) return w.unknown;
    if (s.vehicle === 'charging') return w.charging(s.powerW === null ? '' : power(s.powerW, lang)).replace(/ · $/, '');
    return s.vehicle === 'connected' ? w.connected : w.disconnected;
  };

  /** The kWh and cents of a charge as of `index` (rule 8); a backwards index reads as nothing yet. */
  function figures(charge, index) {
    const kwh = energyKwh(charge.startIndex, index);
    const shown = kwh === null ? 0 : kwh;
    return { kwh: shown, cents: amountCents(shown, charge.priceCentsPerKwh) };
  }

  const atLabel = (iso, lang) => parisTime(iso, lang);

  /** Rule 4 — the stays the socket can bill, with the guest and the lodging as the operator reads them. */
  const candidates = () => residents();

  /**
   * Rule 8-11 — closes the open charge at `index`: the energy, the amount, the line it writes (nothing under 0,1 kWh, nothing when the meter went backwards).
   * → `{ ok, billed, line? }` or a refusal when the stay's note cannot take the line.
   */
  function closeCharge(charge, { index, readAt, endedBy, stale = false }) {
    const kwh = energyKwh(charge.startIndex, index);
    const closedAt = now().toISOString();
    if (kwh === null) {
      charges.close(charge.id, {
        endedAt: closedAt, endIndex: index, endIndexReadAt: readAt, endedBy, energyDeciKwh: 0, amountCents: 0, flag: 'meter-reset',
      });
      return { ok: true, billed: false, flag: 'meter-reset' };
    }
    const deci = deciOf(kwh);
    const cents = amountCents(kwh, charge.priceCentsPerKwh);
    const flag = stale ? 'stale-index' : null;
    if (deci < 1) {
      charges.close(charge.id, {
        endedAt: closedAt, endIndex: index, endIndexReadAt: readAt, endedBy, energyDeciKwh: 0, amountCents: 0, flag,
      });
      return { ok: true, billed: false };
    }
    const w = T('fr');
    const label = w.line(number(kwh, 0.1, 'fr'), eur(charge.priceCentsPerKwh, 'fr'));
    const note = stale ? ` (index relevé à ${atLabel(readAt, 'fr')})` : '';
    const sold = sellLine({
      reservationId: charge.reservationId,
      chargeId: charge.id,
      label,
      amountCents: cents,
      history: { field: 'extraSale', label: 'Recharge VE', from: null, to: `${kwhLabel(kwh, 'fr')} · ${eur(cents, 'fr')}${note}` },
      now: now(),
    });
    if (!sold.ok) return sold;
    charges.close(charge.id, {
      endedAt: closedAt, endIndex: index, endIndexReadAt: readAt, endedBy, energyDeciKwh: deci, amountCents: cents, flag,
    });
    const written = charges.lineOf(charge.reservationId, charge.id);
    charges.setLine(charge.id, written ? written.lineId : null, written ? written.description : null);
    return { ok: true, billed: true, line: { label, amountCents: cents, energyKwh: kwh } };
  }

  /**
   * Rules 5-7, 11, 13c-13d — who the socket bills from now on. `reservationId` null = the owner's own vehicle. `fromSession` takes the plug-in session back
   * (its start index, bounded by the moment the current payer became the payer). → `{ ok: true, billed, line? }` or `{ ok: false, status, code, message }`.
   */
  function setPayer({ reservationId = null, fromSession = false, by = null }) {
    const state = socket();
    const session = charges.session();
    if (!state) return fail(409, 'EV_NOT_CONFIGURED', 'La recharge VE n’est pas réglée (Studio › Établissement › Recharge VE).');
    const current = charges.current();
    const target = reservationId === null || reservationId === undefined ? null : Number(reservationId);
    if ((current ? current.reservationId : null) === target) return { ok: true, billed: false, unchanged: true };
    if (target !== null && !candidates().some((c) => c.reservationId === target)) {
      return fail(409, 'EV_STAY_NOT_IN_RESIDENCE', 'Ce séjour n’est pas en cours : la prise ne peut pas lui être facturée.');
    }
    if (fromSession && !(session && current && session.startIndex !== null)) return fail(409, 'EV_NO_SESSION', 'Aucune recharge en cours à reprendre.');
    if (target !== null && state.silent) return fail(409, 'EV_HOUSE_SILENT', 'La maison ne répond pas : impossible de relever le compteur.');
    if (!fromSession && !state.energy) return fail(409, 'EV_HOUSE_SILENT', 'La maison ne répond pas : impossible de relever le compteur.');

    const at = fromSession && current
      ? { index: Math.max(session.startIndex, current.startIndex), readAt: session.startedAt > current.startedAt ? session.startedAt : current.startedAt }
      : { index: state.energy.index, readAt: state.energy.readAt };
    const startedAt = fromSession ? at.readAt : now().toISOString();
    let outcome = { ok: true, billed: false };
    if (current) {
      outcome = closeCharge(current, { index: at.index, readAt: at.readAt, endedBy: by, stale: state.silent && !fromSession });
      if (!outcome.ok) return outcome;
    }
    if (target !== null) {
      charges.open({
        reservationId: target, chargerId: state.chargerId, priceCentsPerKwh: state.priceCents, startedAt, startIndex: at.index, indexUnit: state.energy ? state.energy.unit : null, startedBy: by,
      });
      // The operator chose this payer while the car was already charging: that is the notification's answer, not a charge to announce.
      if (session && state.vehicle === 'charging') charges.markPushed(now().toISOString());
    }
    return outcome;
  }

  /** Rule 12-13 — a departure or a deleted stay frees the socket; nothing is billed for a deleted one. */
  function release(reservationId) {
    const current = charges.current();
    if (!current || current.reservationId !== Number(reservationId)) return;
    charges.close(current.id, {
      endedAt: now().toISOString(), endIndex: current.startIndex, endIndexReadAt: null, endedBy: 'deleted', energyDeciKwh: 0, amountCents: 0, flag: null,
    });
  }

  /** Rule 4 — the payer now and its charge so far, in the operator's words. */
  function payerView(state, lang = 'fr') {
    const current = charges.current();
    if (!current) return null;
    const who = stayLabel(current.reservationId);
    const f = state && state.energy ? figures(current, state.energy.index) : { kwh: 0, cents: 0 };
    return {
      reservationId: current.reservationId,
      guestName: who.guestName,
      lodgingName: who.lodgingName,
      since: current.startedAt,
      sinceLabel: T(lang).since(atLabel(current.startedAt, lang)),
      priceLabel: T(lang).perKwh(eur(current.priceCentsPerKwh, lang)),
      energyKwh: f.kwh,
      energyLabel: kwhLabel(f.kwh, lang),
      amountCents: f.cents,
      amountLabel: eur(f.cents, lang),
    };
  }

  /** Rule 12 — the departure SAS step: the stay's charge in progress as the operator reads it, or null when the stay is not the payer. */
  function payerOf(reservationId) {
    const current = charges.current();
    if (!current || current.reservationId !== Number(reservationId)) return null;
    return payerView(socket());
  }

  /** `GET /api/guest-app/ev-charging` — rules 4, 7, 13c. `session` is `evSessions.view()`. */
  function operatorView(session = null) {
    const state = socket();
    const base = { configured: Boolean(state), ownerLabel: OWNER };
    if (!state) return { ...base, candidates: [], payer: null, session: null, refusal: null };
    const payer = payerView(state);
    const silentAt = state.lastPollAt ? atLabel(state.lastPollAt, 'fr') : null;
    return {
      ...base,
      price: { cents: state.priceCents, label: T('fr').perKwh(eur(state.priceCents, 'fr')) },
      socket: {
        vehicle: state.vehicle,
        stateLabel: state.silent ? (silentAt ? `Sans nouvelle depuis ${silentAt}` : 'Sans nouvelle de la maison') : stateLabel(state, 'fr'),
        silent: state.silent,
        indexLabel: state.energy ? `${number(state.energy.index, 0.1, 'fr')} kWh` : null,
      },
      payer,
      candidates: candidates(),
      session: session && payer ? { since: session.startedAt, sinceLabel: session.startLabel, movable: session.movable } : null,
      refusal: state.silent ? { code: 'EV_HOUSE_SILENT', message: 'La maison ne répond pas : impossible de relever le compteur.' } : null,
    };
  }

  /**
   * `GET /public/v1/guest/ev-charging` — rules 14-16. `stay` is the guest's. A stay that is not the payer sees the price and « demandez-nous »;
   * the stay's finished charges follow, each marked paid once the note no longer asks for it.
   */
  function guestView(stay, lang = 'fr') {
    const state = socket();
    const cfg = config();
    if (!cfg) return null;
    const w = T(lang);
    const view = {
      pricePerKwh: cfg.priceCents / 100,
      priceLabel: w.perKwh(eur(cfg.priceCents, lang)),
      activateText: w.activate,
      active: null,
      past: [],
    };
    if (stay.demo || !stay.id) return view;
    const due = new Set(noteDueLabels(stay.id));
    view.past = charges.billedFor(stay.id).map((c) => ({
      endedAt: c.endedAt,
      dateLabel: atLabel(c.endedAt, lang),
      energyKwh: c.energyDeciKwh / 10,
      energyLabel: kwhLabel(c.energyDeciKwh / 10, lang),
      amountCents: c.amountCents,
      amountLabel: eur(c.amountCents, lang),
      paid: !due.has(c.lineLabel),
    }));
    const current = charges.current();
    if (!current || current.reservationId !== Number(stay.id) || !state) return view;
    const index = state.energy ? state.energy.index : current.startIndex;
    const f = figures(current, index);
    view.active = {
      since: current.startedAt,
      sinceLabel: w.since(atLabel(current.startedAt, lang)),
      energyKwh: f.kwh,
      energyLabel: kwhLabel(f.kwh, lang),
      amount: f.cents / 100,
      amountLabel: eur(f.cents, lang),
      priceLabel: w.perKwh(eur(current.priceCentsPerKwh, lang)),
      state: state.vehicle,
      stateLabel: stateLabel(state, lang),
      powerKw: state.powerW === null ? null : Math.round(state.powerW / 100) / 10,
      stale: state.silent,
      readLabel: state.silent ? w.lastReadAt(atLabel(state.lastPollAt || current.startedAt, lang)) : w.readAt(atLabel(state.lastPollAt, lang)),
    };
    return view;
  }

  /** Rule 14 — the home's card under the stay card, or null. */
  function homeCard(stay, lang = 'fr') {
    const current = charges.current();
    if (!current || stay.demo || current.reservationId !== Number(stay.id)) return null;
    const state = socket();
    if (!state) return null;
    const f = figures(current, state.energy ? state.energy.index : current.startIndex);
    return { title: T(lang).cardTitle, label: `${T(lang).cardTitle} · ${kwhLabel(f.kwh, lang)} · ${eur(f.cents, lang)}` };
  }

  /** The pairs the house is asked to send while the socket is set up (rule 2), whatever the lodgings show. */
  function selection() {
    const cfg = config();
    return cfg ? Object.values(ALIASES).map((alias) => ({ equipmentId: cfg.chargerId, alias })) : [];
  }

  return {
    socket, candidates, setPayer, release, payerOf, operatorView, guestView, homeCard, selection, current: () => charges.current(), stateLabel,
  };
}

module.exports = {
  createEvCharging, energyKwh, amountCents, indexKwh, priceCentsOf, ALIASES, OWNER, HOUSE_SILENT_MS, EV_CHARGE_ACTIVE,
};
