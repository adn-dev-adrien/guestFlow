/**
 * « Couchages » — who sleeps where (specs/guest-app/guest-app-party-and-beds.md rules 13, 15-24, 26-31).
 *
 *   `/me`'s `bedsCard`                         → `cardOf(guest, lang)`: the home card, or null
 *   GET  /public/v1/guest/beds                  → { floors, travellers, babies, babyBeds, assignment, planChanged, suggestion, frozen, frozenSentence, deadline }  404 BEDS_NOT_OFFERED
 *   POST /public/v1/guest/beds/suggest { beds, cots } → { beds, cots }  the draft completed for the travellers still missing (rules 22, 28)
 *   PUT  /public/v1/guest/beds { beds, cots, message } → { assignment, counters, lines, notice, hint }  409 BEDS_FROZEN | BEDS_PLAN_CHANGED  400 BEDS_INVALID
 *   GET  /api/guest-app/reservations/:id/beds   → { beds: { lines, message, validatedAt, stale } | null }  the fiche's read-only block (rule 30)
 *
 * The page is offered when the lodging has a bed plan and the stay carries a bed linen option (rule 13). The client only draws and holds a draft; this controller judges the
 * assignment, derives the counters the fiche stores (`reservations.setBedsFromPlan`) and tells the staff once a message is new. A demo stay answers from the demo and writes nothing.
 */

const sdk = require('../../sdk');
const bedPlan = require('../bedPlan');
const words = require('../bedPlanWords');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const { invalid, isObject } = require('./inputShape');

const publicHttp = sdk.coreModule('publicHttp');
const change = () => sdk.coreModule('arrivalTimeChange');

const HISTORY_LABEL = 'Couchages répartis dans l’application séjour';
const sum = (record) => Object.values(record || {}).reduce((a, n) => a + n, 0);

const REASONS = { shape: 'invalidRequest', places: 'bedsPlaces', double: 'bedsDouble', total: 'bedsTotal', appoint: 'bedsAppoint', cots: 'bedsCots' };

const ROLLBACK = Symbol('bedPlanRollback');

function buildBedPlanController({
  db, stays, lodgings, assignments, push, now,
}) {
  /** What the assignment stands on, or null when it is not offered (rule 13). */
  function contextOf(guest) {
    const { stay } = guest;
    if (!stay || stay.kind !== 'reservation' || !['stay', 'preArrival'].includes(guest.mode)) return null;
    const plan = lodgings().bedPlanOf(stay.propertyId);
    if (!bedPlan.hasBeds(plan)) return null;
    const travellers = Number(stay.adults || 0) + Number(stay.teens || 0) + Number(stay.children || 0);
    if (stay.demo) return { stay, plan, travellers, babyBeds: Number(stay.babies || 0), demo: true, frozen: false };
    const facts = stays().bedFacts(stay.id);
    if (!facts || !facts.hasLinen) return null;
    return {
      stay, plan, travellers, babyBeds: facts.babyBeds, demo: false, frozen: bedPlan.isFrozen(stay.startDate, now()),
    };
  }

  /** The stored assignment when it still holds: made on this plan (rule 29) and for no more people than the party (edge case). `{ assignment, planChanged }`. */
  function standingOf(ctx) {
    const stored = ctx.demo ? null : assignments().get(ctx.stay.id);
    if (!stored) return { assignment: null, planChanged: false };
    if (stored.planHash !== bedPlan.planHash(ctx.plan)) return { assignment: null, planChanged: true };
    if (sum(stored.beds) > ctx.travellers) return { assignment: null, planChanged: false };
    return { assignment: stored, planChanged: false };
  }

  /** Rule 15, 27-29 — the home card. */
  function cardOf(guest, lang) {
    const ctx = contextOf(guest);
    if (!ctx) return null;
    const { assignment, planChanged } = standingOf(ctx);
    const placed = assignment ? sum(assignment.beds) : 0;
    const complete = assignment && placed === ctx.travellers;
    const rooms = assignment ? bedPlan.roomsOf(ctx.plan).filter((r) => bedPlan.bedsOf(ctx.plan).some((b) => b.roomId === r.id && assignment.beds[b.id])).length : 0;
    let state = 'todo';
    if (ctx.frozen) state = complete ? 'closedDone' : 'closed';
    else if (planChanged) state = 'redo';
    else if (assignment) state = complete ? 'done' : 'partial';
    return words.card({
      state, travellers: ctx.travellers, placed, rooms, startDate: ctx.stay.startDate,
    }, lang);
  }

  /**
   * specs/emails/pre-arrival-app-entries.md rule 1 — what the pre-arrival e-mails say of a stay's bed plan: `toFill` (offered, not frozen, someone or a cot still to place), `done`
   * (everyone placed), or null; with the last open day.
   */
  function emailStateOf(stay) {
    const ctx = contextOf({ stay, mode: 'preArrival' });
    if (!ctx || ctx.frozen) return null;
    const { assignment } = standingOf(ctx);
    const complete = assignment && sum(assignment.beds) === ctx.travellers && sum(assignment.cots) === bedPlan.cotsToPlace(ctx.plan, ctx.babyBeds);
    return { state: complete ? 'done' : 'toFill', deadline: bedPlan.lastOpenDay(stay.startDate) };
  }

  function viewOf(ctx, lang) {
    const { assignment, planChanged } = standingOf(ctx);
    return {
      floors: ctx.plan.floors.map((f) => ({
        id: f.id,
        name: f.name,
        rooms: f.rooms.map((r) => ({
          id: r.id,
          name: r.name,
          cots: r.cots,
          note: r.note || null,
          beds: r.beds.map((b) => ({
            id: b.id, type: b.type, extra: b.type === 'extra' || b.extra === true, places: bedPlan.PLACES[b.type], note: b.note || null,
          })),
        })),
      })),
      travellers: ctx.travellers,
      babies: Number(ctx.stay.babies || 0),
      babyBeds: ctx.babyBeds,
      cotsToPlace: bedPlan.cotsToPlace(ctx.plan, ctx.babyBeds),
      cotsSurplusSentence: ctx.babyBeds > bedPlan.cotsToPlace(ctx.plan, ctx.babyBeds) ? words.cotsSurplus(ctx.babyBeds - bedPlan.cotsToPlace(ctx.plan, ctx.babyBeds), lang) : null,
      assignment: assignment ? {
        beds: assignment.beds, cots: assignment.cots, message: assignment.message, validatedAt: assignment.validatedAt,
      } : null,
      planChanged,
      suggestion: bedPlan.suggest(ctx.plan, ctx.travellers, ctx.babyBeds, assignment || {}),
      doubleHoldsOne: bedPlan.doubleHoldsOne(ctx.travellers),
      frozen: ctx.frozen,
      frozenSentence: ctx.frozen ? words.frozenSentence(ctx.stay.startDate, lang) : null,
      deadline: bedPlan.lastOpenDay(ctx.stay.startDate),
      hint: words.untilHint(ctx.stay.startDate, lang),
    };
  }

  const notOffered = (res) => fail(res, refusal(404, 'BEDS_NOT_OFFERED', 'bedsNotOffered'));

  function read(req, res) {
    const ctx = contextOf(req.guest);
    if (!ctx) return notOffered(res);
    return publicHttp.ok(res, viewOf(ctx, languageOf(req, req.guest.stay)));
  }

  /** Rules 22, 28 — the guest's draft completed for the travellers still missing: what is placed stays, only the free beds are filled. A draft the plan no longer holds is not completed. */
  function suggest(req, res) {
    const ctx = contextOf(req.guest);
    if (!ctx) return notOffered(res);
    const { body } = req;
    if (!isObject(body) || !isObject(body.beds) || !isObject(body.cots)) return fail(res, invalid('invalidRequest'));
    const known = new Set(bedPlan.bedsOf(ctx.plan).map((b) => b.id));
    const rooms = new Set(bedPlan.roomsOf(ctx.plan).map((r) => r.id));
    const whole = (record, ids) => Object.entries(record).every(([id, n]) => ids.has(id) && Number.isInteger(n) && n > 0);
    if (!whole(body.beds, known) || !whole(body.cots, rooms)) return fail(res, invalid('invalidRequest'));
    return publicHttp.ok(res, bedPlan.suggest(ctx.plan, ctx.travellers, ctx.babyBeds, body));
  }

  /** Rule 26 — the staff's push of a message new or changed, once the rows are written. Best effort: a failure never reaches the guest. */
  function tellMessage(ctx, message) {
    Promise.resolve()
      .then(() => {
        const lodging = change().stayName(ctx.stay.id, 'fr') || (lodgings().get(ctx.stay.propertyId) || {}).name || '';
        return push().sendToPref(words.PUSH_CHANNEL, { ...words.pushOf({ lodging, message }), url: `/reservations/${ctx.stay.id}` });
      })
      .catch(() => {});
  }

  function write(req, res) {
    const { guest, body } = req;
    const lang = languageOf(req, guest.stay);
    const ctx = contextOf(guest);
    if (!ctx) return notOffered(res);
    if (!isObject(body) || Object.keys(body).some((key) => !['beds', 'cots', 'message'].includes(key)) || (body.message !== undefined && typeof body.message !== 'string')) {
      return fail(res, invalid('invalidRequest'));
    }
    const message = String(body.message || '').trim();
    if (message.length > bedPlan.LIMITS.message) return fail(res, refusal(400, 'INVALID_INPUT', 'bedsMessageLength', { max: bedPlan.LIMITS.message }));
    if (ctx.frozen) return fail(res, refusal(409, 'BEDS_FROZEN', 'bedsFrozen'));
    const checked = bedPlan.checkAssignment(ctx.plan, body, ctx);
    if (checked.refusal === 'planChanged') return fail(res, refusal(409, 'BEDS_PLAN_CHANGED', 'bedsPlanChanged'));
    if (checked.refusal) return fail(res, refusal(400, 'BEDS_INVALID', REASONS[checked.reason] || 'invalidRequest'));
    const counters = bedPlan.countersOf(ctx.plan, checked.beds);
    const assignment = {
      beds: checked.beds, cots: checked.cots, message, validatedAt: now().toISOString(),
    };
    const answer = {
      assignment,
      counters,
      lines: words.lines({
        rooms: bedPlan.roomsOf(ctx.plan), beds: bedPlan.bedsOf(ctx.plan), occ: checked.beds, cots: checked.cots,
      }, lang),
      notice: words.notice(lang),
      hint: words.untilHint(ctx.stay.startDate, lang),
    };
    if (ctx.demo) return publicHttp.ok(res, { ...answer, demo: true });
    const before = assignments().get(ctx.stay.id);
    // The counters and the assignment stand or fall together: a failure of the second leaves the first unwritten.
    try {
      db().transaction(() => {
        const written = sdk.core.reservations.setBedsFromPlan(ctx.stay.id, counters, HISTORY_LABEL);
        if (written.status !== 200) throw ROLLBACK;
        assignments().save(ctx.stay.id, {
          beds: checked.beds, cots: checked.cots, message, planHash: bedPlan.planHash(ctx.plan), now: now(),
        });
      })();
    } catch (err) {
      if (err !== ROLLBACK) throw err;
      return fail(res, refusal(409, 'BEDS_NOT_OFFERED', 'bedsNotOffered'));
    }
    if (message && (!before || before.message !== message)) tellMessage(ctx, message);
    return publicHttp.ok(res, answer);
  }

  /** Rule 30 — the fiche's read-only block: one line per room, the guest's message, the validation date; `stale` when the plan moved since. */
  function staffRead(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Identifiant invalide' });
    const stay = stays().byId(id);
    const stored = stay && assignments().get(id);
    const plan = stay && lodgings().bedPlanOf(stay.propertyId);
    if (!stored || !bedPlan.hasBeds(plan)) return res.json({ beds: null });
    const stale = stored.planHash !== bedPlan.planHash(plan);
    return res.json({
      beds: {
        lines: stale ? [] : words.lines({
          rooms: bedPlan.roomsOf(plan), beds: bedPlan.bedsOf(plan), occ: stored.beds, cots: stored.cots,
        }),
        message: stored.message,
        validatedAt: stored.validatedAt,
        stale,
      },
    });
  }

  return {
    cardOf, emailStateOf, read, suggest, write, staffRead,
  };
}

module.exports = { buildBedPlanController, HISTORY_LABEL };
