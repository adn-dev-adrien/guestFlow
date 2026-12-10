/**
 * The « Domotique » page (specs/guest-app/guest-app-home-automation.md §3.C-§3.D, §4.3).
 *
 * Guest side: the page ready to render, a tap on a light, the state of that tap. Studio side: the lodging's blocks,
 * the catalogue shaped as pickers, the preview. The house's data comes from the Sowel connector through
 * `ctx.core.homeData()` (SDK 2.28.0) — this plugin never reads its tables and never calls the house.
 */

const sdk = require('../../sdk');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const { buildHomeView, HIDE_MS, FRESH_MS } = require('../homeView');
const { validateHomeBlocks } = require('../homeBlocksValidation');
const { SETPOINT } = require('../homeHeating');
const { KINDS, LIST_KINDS, fits, equipmentsOf, heatingIdOf, selectionOf } = require('../homeRoles');

const publicHttp = sdk.coreModule('publicHttp');

const MINUTE = 60 * 1000;

const parisDateTime = (iso) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(iso)).replace(' ', ' à ').replace(':', ' h ');

/**
 * Rule 15 (amended by rule 27) — the channel as Studio says it, judged on the house's last poll. The operator's way to fix it comes with the state (`link`): an off
 * connector has no Intégrations tab, so it points at the Plugins page; before the first poll the plugin is on and its Intégrations tab is the place.
 */
function channelView(data, now) {
  if (!data) {
    return { state: 'off', message: 'Le connecteur Sowel n’est pas actif (Paramètres › Plugins).', link: { label: 'Paramètres › Plugins', to: '/parametres/plugins' } };
  }
  const c = data.channel();
  if (!c.lastPollAt) {
    return {
      state: 'never', message: 'Sowel n’a encore rien envoyé.', equipments: c.equipments, link: { label: 'Paramètres › Intégrations', to: '/settings/integrations?tab=gate-access' },
    };
  }
  const age = now.getTime() - Date.parse(c.lastPollAt);
  if (age <= FRESH_MS) {
    const minutes = Math.max(1, Math.round(age / MINUTE));
    return { state: 'ok', message: `Reçu de Sowel il y a ${minutes} min.`, equipments: c.equipments };
  }
  return {
    state: age > HIDE_MS ? 'gone' : 'silent',
    message: `Plus de nouvelles de Sowel depuis le ${parisDateTime(c.lastPollAt)}.`
      + (age > HIDE_MS ? ' La tuile Domotique est masquée chez les voyageurs.' : ''),
    equipments: c.equipments,
  };
}

/** Rule 13 — the pickers: the catalogue's equipments fitting each kind, by zone then name; a gone one is flagged. */
function pickersOf(catalog, blocks) {
  const referenced = new Set(blocks.flatMap((b) => equipmentsOf(b).map((e) => e.equipmentId)));
  const heatings = new Set(blocks.flatMap((b) => (b.items || []).map(heatingIdOf).filter(Boolean)));
  const choice = (e) => ({
    id: e.id,
    label: e.zonePath ? `${e.zonePath} — ${e.name}` : e.name,
    ...(e.goneAt ? { gone: `Introuvable dans Sowel depuis le ${parisDateTime(e.goneAt)}` } : {}),
    ...(e.guestSwitchable ? { guestSwitchable: true } : {}),
  });
  const pickers = Object.fromEntries(KINDS.map((kind) => [kind, catalog
    .filter((e) => fits(kind, e) && (!e.goneAt || referenced.has(e.id)))
    .map(choice)]));
  // Rule 12 of specs/guest-app/guest-app-heating-control.md — the entrusted heatings; one a room still holds but Sowel no longer entrusts stays listed, disabled.
  pickers.heating = catalog
    .filter((e) => (fits('heating', e) && (!e.goneAt || heatings.has(e.id))) || heatings.has(e.id))
    .map((e) => ({ ...choice(e), ...(fits('heating', e) ? {} : { disabled: 'Non confié aux voyageurs dans Sowel' }) }));
  return pickers;
}

/** Rule 23 — the house's last confirmed command per light read by the page. */
const confirmedOf = (data, pairs) => data.confirmed([...new Set(pairs.map((p) => p.equipmentId))]);

/** Rule 11 of the heating spec — the heating orders the house confirmed for this stay, `{ equipmentId, mode, setpoint, answeredAt }`. */
const confirmedHeatingOf = (data, pairs, stay) => (stay && data.confirmedHeating
  ? data.confirmedHeating([...new Set(pairs.map((p) => p.equipmentId))], stay.id)
  : []);

function buildHomeController({
  homeBlocks, lodgings, homeData = () => sdk.core.homeData(), now = () => new Date(), demoCommands = () => null,
}) {
  const propertyIdOf = (req) => {
    const id = Number(req.params.propertyId);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  /** Everything the view needs for one lodging, or null without a connector. */
  function viewOf(propertyId, lang, simulated = [], heating = true, stay = null, demoHeating = null) {
    const data = homeData();
    if (!data) return null;
    const blocks = homeBlocks().blocksOf(propertyId);
    const catalog = data.catalog();
    const pairs = selectionOf([blocks], catalog);
    // Demo mode rule 13 — the lights a demo session switched read as the house would confirm them; the readings stay real.
    const confirmed = [
      ...simulated.map(({ equipmentId, value }) => ({ equipmentId, value, answeredAt: now().toISOString() })),
      ...confirmedOf(data, pairs),
    ];
    return buildHomeView({
      blocks, catalog, readings: data.readings(pairs), series: data.series(pairs), confirmed,
      confirmedHeating: heating && !demoHeating ? confirmedHeatingOf(data, pairs, stay) : [],
      stay,
      lastPollAt: data.channel().lastPollAt, now: now(), lang, heating, demoHeating,
    });
  }

  /**
   * Demo mode rules 21-22 — what a demo session reads of the heating: in the « stay » moment the rooms with a heating are pilotable, with the state its own orders left;
   * before the arrival and after the departure the rooms stay plain, as for a real stay.
   */
  function heatingOf(req) {
    const demo = Boolean(req.guest.demo);
    const live = !demo || req.guest.mode === 'stay';
    return { heating: live, demoHeating: demo && live ? demoCommands().settledHeating(req.guest.session.id) : null };
  }

  /**
   * Rules 1-2 of specs/guest-app/guest-app-heating-control.md — the room the guest names, with its heating, if the page
   * would show it pilotable now (the same view the guest reads, so the two never disagree).
   */
  function pilotableRoom(propertyId, roomId, lang, req) {
    const { heating, demoHeating } = heatingOf(req);
    const view = viewOf(propertyId, lang, [], heating, req.guest.stay, demoHeating);
    if (!view) return null;
    const rooms = view.blocks.find((b) => b.kind === 'rooms');
    const room = rooms && rooms.items.find((r) => r.id === roomId && r.heating);
    if (!room) return null;
    const block = homeBlocks().blocksOf(propertyId).find((b) => b.kind === 'rooms');
    const item = block.items.find((i) => i.id === roomId);
    return { room, heatingId: item.heatingId };
  }

  /** Rule 17 (amended by rule 27) — a live connector that polled within 6 h, and a block on with a present equipment. */
  function ready(propertyId) {
    const data = homeData();
    if (!data) return false;
    const { lastPollAt } = data.channel();
    if (!lastPollAt || now().getTime() - Date.parse(lastPollAt) > HIDE_MS) return false;
    const present = new Set(data.catalog().filter((e) => !e.goneAt).map((e) => e.id));
    return homeBlocks().blocksOf(propertyId)
      .some((b) => b.on && equipmentsOf(b).some(({ equipmentId }) => present.has(equipmentId)));
  }

  /** Rule 4 — what every lodging's switched-on blocks read. */
  function selection() {
    const data = homeData();
    if (!data) return [];
    return selectionOf(homeBlocks().all().map((l) => l.blocks), data.catalog());
  }

  /** The light the tap names, if the guest may switch it now (rule 7). */
  function pilotableLight(propertyId, lightId) {
    const data = homeData();
    if (!data) return null;
    const block = homeBlocks().blocksOf(propertyId).find((b) => b.kind === 'lights' && b.on);
    const item = block && block.items.find((i) => i.id === lightId);
    if (!item || !item.pilotable) return null;
    const entry = data.catalog().find((e) => e.id === item.equipmentId);
    if (!entry || entry.goneAt || !entry.guestSwitchable) return null;
    return item;
  }

  const COMMAND_TEXT = Object.freeze({
    fr: {
      expired: 'La maison ne répond pas. Réessayer dans un instant.',
      not_occupied: 'Possible uniquement pendant le séjour.',
      rate_limited: 'Trop de demandes. Réessayer dans quelques minutes.',
      refused: 'Commande refusée par la maison.',
    },
    en: {
      expired: 'The house is not answering. Try again in a moment.',
      not_occupied: 'Only possible during the stay.',
      rate_limited: 'Too many requests. Try again in a few minutes.',
      refused: 'The house refused the command.',
    },
  });

  function commandView(command, lang) {
    const words = COMMAND_TEXT[lang] || COMMAND_TEXT.fr;
    const state = command.state === 'collected' ? 'pending' : command.state;
    const message = state === 'expired' ? words.expired
      : (state === 'refused' ? (words[command.reason] || words.refused) : null);
    return { id: command.id, state, on: command.value === 'on', ...(message ? { message } : {}) };
  }

  return {
    ready,
    selection,

    /** GET /public/v1/guest/home — rule 18. */
    read(req, res) {
      const lang = languageOf(req, req.guest.stay);
      const { heating, demoHeating } = heatingOf(req);
      const view = viewOf(req.guest.lodging.propertyId, lang, req.guest.demo ? demoCommands().settled(req.guest.session.id) : [], heating, req.guest.stay, demoHeating);
      if (!view) return fail(res, refusal(404, 'MODULE_OFF', 'moduleOff'));
      return publicHttp.ok(res, view);
    },

    /** POST /public/v1/guest/home/lights/:lightId — rules 7-8, 10. */
    switchLight(req, res) {
      const on = req.body && req.body.on;
      if (typeof on !== 'boolean') return fail(res, refusal(400, 'INVALID_REQUEST', 'invalidRequest'));
      const propertyId = req.guest.lodging.propertyId;
      const item = pilotableLight(propertyId, String(req.params.lightId));
      if (!item) return fail(res, refusal(403, 'NOT_PILOTABLE', 'lightNotPilotable'));
      // Demo mode rule 13 — accepted, then done after a moment; the house is never called.
      if (req.guest.demo) {
        const simulated = demoCommands().queue(req.guest.session.id, { equipmentId: item.equipmentId, value: on ? 'on' : 'off' });
        return res.status(202).json({ data: commandView(simulated, languageOf(req, req.guest.stay)) });
      }
      const queued = homeData().queueCommand({
        stayId: req.guest.stay.id,
        propertyId,
        equipmentId: item.equipmentId,
        lightId: item.id,
        value: on ? 'on' : 'off',
      });
      // Rule 10 — the same tap again within 2 s is the same command: it does not use one of the stay's taps.
      if (queued.deduped) res.locals.homeDeduped = true;
      return res.status(202).json({ data: commandView(queued, languageOf(req, req.guest.stay)) });
    },

    /**
     * POST /public/v1/guest/home/heating/:roomId — rules 1, 6, 8-10: `{ on }` switches comfort / frost, `{ setpoint }`
     * sets the temperature. The house checks it again (rule 4); this is the first refusal, not the only one.
     */
    switchHeating(req, res) {
      const body = req.body || {};
      const hasOn = body.on !== undefined;
      const hasSetpoint = body.setpoint !== undefined;
      if (hasOn === hasSetpoint || (hasOn && typeof body.on !== 'boolean')) return fail(res, refusal(400, 'INVALID_REQUEST', 'invalidRequest'));
      const lang = languageOf(req, req.guest.stay);
      const found = pilotableRoom(req.guest.lodging.propertyId, String(req.params.roomId), lang, req);
      if (!found) return fail(res, refusal(403, 'NOT_PILOTABLE', 'roomNotPilotable'));
      // Rule 17 — a room the host drives or whose window is open takes no order.
      if (!found.room.heating.editable) return fail(res, refusal(403, 'NOT_EDITABLE', 'roomNotEditable'));
      let payload;
      if (hasOn) {
        payload = body.on ? { mode: 'comfort', setpoint: found.room.heating.setpointValue } : { mode: 'frost', setpoint: null };
      } else {
        const v = body.setpoint;
        let key = null;
        if (typeof v !== 'number' || !Number.isFinite(v)) key = 'setpointNumber';
        else if (v < SETPOINT.min || v > SETPOINT.max) key = 'setpointRange';
        else if (Math.round(v / SETPOINT.step) * SETPOINT.step !== v) key = 'setpointStep';
        if (key) return fail(res, refusal(422, 'INVALID_SETPOINT', key), { field: 'setpoint' });
        payload = { mode: 'comfort', setpoint: v };
      }
      // Demo mode rule 23 — judged above like a real order, then accepted and done after a moment; the house is never called.
      if (req.guest.demo) {
        const simulated = demoCommands().queue(req.guest.session.id, {
          equipmentId: found.heatingId, value: payload.mode === 'comfort' ? 'on' : 'off', kind: 'heating', payload,
        });
        return res.status(202).json({ data: commandView(simulated, lang) });
      }
      const queued = homeData().queueCommand({
        stayId: req.guest.stay.id,
        propertyId: req.guest.lodging.propertyId,
        equipmentId: found.heatingId,
        kind: 'heating',
        payload,
      });
      if (queued.deduped) res.locals.homeDeduped = true;
      return res.status(202).json({ data: commandView(queued, lang) });
    },

    /** GET /public/v1/guest/home/commands/:id — rule 22: a stay reads its own taps only. */
    command(req, res) {
      if (req.guest.demo) {
        const simulated = demoCommands().read(req.guest.session.id, req.params.id);
        if (!simulated) return fail(res, refusal(404, 'NOT_FOUND', 'commandNotFound'));
        return publicHttp.ok(res, commandView(simulated, languageOf(req, req.guest.stay)));
      }
      const data = homeData();
      const id = Number(req.params.id);
      const command = data && Number.isInteger(id) && id > 0 ? data.command(id) : null;
      if (!command || command.stayId !== req.guest.stay.id) return fail(res, refusal(404, 'NOT_FOUND', 'commandNotFound'));
      return publicHttp.ok(res, commandView(command, languageOf(req, req.guest.stay)));
    },

    /** GET /api/guest-app/lodgings/:propertyId/home — rules 12-15. */
    studioRead(req, res) {
      const id = propertyIdOf(req);
      if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
      if (!lodgings().get(id)) return res.status(404).json({ error: 'Logement introuvable' });
      const data = homeData();
      const blocks = homeBlocks().blocksOf(id);
      return res.json({
        channel: channelView(data, now()),
        blocks,
        pickers: pickersOf(data ? data.catalog() : [], blocks),
      });
    },

    /** PUT /api/guest-app/lodgings/:propertyId/home — rule 14, every refusal at once. */
    studioWrite(req, res) {
      const id = propertyIdOf(req);
      if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
      if (!lodgings().get(id)) return res.status(404).json({ error: 'Logement introuvable' });
      const data = homeData();
      const catalog = data ? data.catalog() : [];
      const result = validateHomeBlocks(req.body && req.body.blocks, catalog);
      if (!result.ok) {
        const n = Object.keys(result.errors).length;
        return res.status(422).json({ error: n > 1 ? `${n} saisies à corriger.` : 'Une saisie à corriger.', errors: result.errors });
      }
      const blocks = homeBlocks().save(id, result.blocks, now());
      return res.json({ channel: channelView(data, now()), blocks, pickers: pickersOf(catalog, blocks) });
    },

    /**
     * POST /api/guest-app/lodgings/:propertyId/home/preview — rule 16: the guest's page for the blocks being edited
     * (or the saved ones without a body), with the real readings. A draft Studio would refuse is refused the same way.
     */
    studioPreview(req, res) {
      const id = propertyIdOf(req);
      if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
      const data = homeData();
      if (!data) return res.json({ live: false, updated: null, blocks: [] });
      const lang = req.query.lang === 'en' ? 'en' : 'fr';
      const catalog = data.catalog();
      let blocks = homeBlocks().blocksOf(id);
      if (req.body && req.body.blocks) {
        const result = validateHomeBlocks(req.body.blocks, catalog);
        if (!result.ok) return res.status(422).json({ error: 'Aperçu impossible tant que des saisies sont refusées.', errors: result.errors });
        blocks = result.blocks;
      }
      const pairs = selectionOf([blocks], catalog);
      return res.json(buildHomeView({
        blocks, catalog, readings: data.readings(pairs), series: data.series(pairs), confirmed: confirmedOf(data, pairs),
        lastPollAt: data.channel().lastPollAt, now: now(), lang,
      }));
    },
  };
}

module.exports = { buildHomeController, channelView, pickersOf, LIST_KINDS };
