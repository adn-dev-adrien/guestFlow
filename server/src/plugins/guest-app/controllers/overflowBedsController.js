/**
 * « Couchages » of the overflow lodging (specs/guest-app/guest-app-party-and-beds.md rules 37-38): its own bed plan as an extra tab of the page, assigned with its persons, its
 * validation writing the linked reservation's counters. The freeze and the offer follow the main stay (rules 13, 27).
 *
 *   GET /public/v1/guest/beds/overflow  → { name, floors, travellers, assignment, planChanged, suggestion, frozen, frozenSentence, deadline, hint }  404 BEDS_NOT_OFFERED (no linked stay)
 *   PUT /public/v1/guest/beds/overflow { beds, message } → { assignment, counters, lines, notice, hint }  409 BEDS_FROZEN | BEDS_PLAN_CHANGED  400 BEDS_INVALID
 *   GET /api/guest-app/reservations/:id/overflow-link → { link: { kind: 'overflow' | 'main', reservationId, reservationNumber, name } | null }  both fiches show it (rule 38)
 *
 * One person at the overflow lodging may sleep alone in a double (rule 37, the exception of rule 17): the judgement is told `solo`. The linked reservation's counters are written
 * through the fiche's own save (`reservations.setBedsFromPlan`), the assignment stored under its id in `guest_bed_assignments`.
 */

const sdk = require('../../sdk');
const bedPlan = require('../bedPlan');
const words = require('../bedPlanWords');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const { invalid, isObject } = require('./inputShape');

const publicHttp = sdk.coreModule('publicHttp');
const HISTORY_LABEL = 'Couchages répartis dans l’application séjour';
const REASONS = { shape: 'invalidRequest', places: 'bedsPlaces', double: 'bedsDouble', total: 'bedsTotal', appoint: 'bedsAppoint', cots: 'bedsCots' };
const ROLLBACK = Symbol('overflowBedsRollback');
const sum = (record) => Object.values(record || {}).reduce((a, n) => a + n, 0);
const peopleOf = (stay) => Number(stay.adults || 0) + Number(stay.teens || 0) + Number(stay.children || 0);

function buildOverflowBedsController({
  db, stays, lodgings, assignments, links, now,
}) {
  /** The linked stay, its plan and persons, or null when the main stay has no linked stay, the plan is empty or the linked stay holds no bed linen (rule 13). */
  function contextOf(guest) {
    const { stay } = guest;
    if (!stay || stay.demo || stay.kind !== 'reservation' || !['stay', 'preArrival'].includes(guest.mode)) return null;
    const link = links().ofStay(stay.id);
    const linked = link && stays().byId(link.overflowReservationId);
    if (!linked || linked.kind !== 'reservation') return null;
    const plan = lodgings().bedPlanOf(linked.propertyId);
    const facts = bedPlan.hasBeds(plan) && stays().bedFacts(linked.id);
    if (!facts || !facts.hasLinen) return null;
    return {
      stay, linked, plan, travellers: peopleOf(linked), name: (lodgings().get(linked.propertyId) || {}).name || '', frozen: bedPlan.isFrozen(stay.startDate, now()),
    };
  }

  function standingOf(ctx) {
    const stored = assignments().get(ctx.linked.id);
    if (!stored) return { assignment: null, planChanged: false };
    if (stored.planHash !== bedPlan.planHash(ctx.plan)) return { assignment: null, planChanged: true };
    if (sum(stored.beds) > ctx.travellers) return { assignment: null, planChanged: false };
    return { assignment: stored, planChanged: false };
  }

  const notOffered = (res) => fail(res, refusal(404, 'BEDS_NOT_OFFERED', 'bedsNotOffered'));

  function read(req, res) {
    const ctx = contextOf(req.guest);
    if (!ctx) return notOffered(res);
    const lang = languageOf(req, ctx.stay);
    const { assignment, planChanged } = standingOf(ctx);
    return publicHttp.ok(res, {
      name: ctx.name,
      floors: ctx.plan.floors.map((f) => ({
        id: f.id,
        name: f.name,
        rooms: f.rooms.map((r) => ({
          id: r.id, name: r.name, cots: 0, beds: r.beds.map((b) => ({ id: b.id, type: b.type, extra: b.type === 'extra' || b.extra === true, places: bedPlan.PLACES[b.type] })),
        })),
      })),
      travellers: ctx.travellers,
      doubleHoldsOne: bedPlan.doubleHoldsOne(ctx.travellers),
      babies: 0,
      babyBeds: 0,
      cotsToPlace: 0,
      cotsSurplusSentence: null,
      assignment: assignment ? { beds: assignment.beds, cots: {}, message: assignment.message, validatedAt: assignment.validatedAt } : null,
      planChanged,
      suggestion: bedPlan.suggest(ctx.plan, ctx.travellers, 0),
      frozen: ctx.frozen,
      frozenSentence: ctx.frozen ? words.frozenSentence(ctx.stay.startDate, lang) : null,
      deadline: bedPlan.lastOpenDay(ctx.stay.startDate),
      hint: words.untilHint(ctx.stay.startDate, lang),
    });
  }

  function write(req, res) {
    const { guest, body } = req;
    const lang = languageOf(req, guest.stay);
    const ctx = contextOf(guest);
    if (!ctx) return notOffered(res);
    if (!isObject(body) || Object.keys(body).some((key) => !['beds', 'cots', 'message'].includes(key))) return fail(res, invalid('invalidRequest'));
    if (ctx.frozen) return fail(res, refusal(409, 'BEDS_FROZEN', 'bedsFrozen'));
    const checked = bedPlan.checkAssignment(ctx.plan, { beds: body.beds, cots: {} }, { travellers: ctx.travellers, babyBeds: 0 });
    if (checked.refusal === 'planChanged') return fail(res, refusal(409, 'BEDS_PLAN_CHANGED', 'bedsPlanChanged'));
    if (checked.refusal) return fail(res, refusal(400, 'BEDS_INVALID', REASONS[checked.reason] || 'invalidRequest'));
    const counters = bedPlan.countersOf(ctx.plan, checked.beds);
    const assignment = {
      beds: checked.beds, cots: {}, message: '', validatedAt: now().toISOString(),
    };
    try {
      db().transaction(() => {
        const written = sdk.core.reservations.setBedsFromPlan(ctx.linked.id, counters, HISTORY_LABEL);
        if (written.status !== 200) throw ROLLBACK;
        assignments().save(ctx.linked.id, {
          beds: checked.beds, cots: {}, message: '', planHash: bedPlan.planHash(ctx.plan), now: now(),
        });
      })();
    } catch (err) {
      if (err !== ROLLBACK) throw err;
      return notOffered(res);
    }
    return publicHttp.ok(res, {
      assignment,
      counters,
      lines: words.lines({
        rooms: bedPlan.roomsOf(ctx.plan), beds: bedPlan.bedsOf(ctx.plan), occ: checked.beds, cots: {},
      }, lang),
      notice: words.notice(lang),
      hint: words.untilHint(ctx.stay.startDate, lang),
    });
  }

  /** Rule 37 — the overflow lodging's draft completed for the travellers still missing, as the main plan's « Suggérer ». */
  function suggest(req, res) {
    const ctx = contextOf(req.guest);
    if (!ctx) return notOffered(res);
    const { body } = req;
    if (!isObject(body) || !isObject(body.beds)) return fail(res, invalid('invalidRequest'));
    const known = new Set(bedPlan.bedsOf(ctx.plan).map((b) => b.id));
    if (!Object.entries(body.beds).every(([id, n]) => known.has(id) && Number.isInteger(n) && n > 0)) return fail(res, invalid('invalidRequest'));
    return publicHttp.ok(res, { ...bedPlan.suggest(ctx.plan, ctx.travellers, 0, { beds: body.beds, cots: {} }), cots: {} });
  }

  /** Rule 38 — what the fiche says of the link: the linked stay seen from the main one, the main one seen from the linked. */
  function linkRead(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Identifiant invalide' });
    const asMain = links().ofStay(id);
    const asLinked = !asMain && links().ofOverflow(id);
    const otherId = asMain ? asMain.overflowReservationId : (asLinked ? asLinked.reservationId : null);
    const other = otherId && stays().byId(otherId);
    if (!other) return res.json({ link: null });
    return res.json({
      link: {
        kind: asMain ? 'overflow' : 'main', reservationId: other.id, reservationNumber: other.reservationNumber || null, name: (lodgings().get(other.propertyId) || {}).name || '',
      },
    });
  }

  return { overflowRead: read, overflowWrite: write, overflowSuggest: suggest, overflowLink: linkRead };
}

module.exports = { buildOverflowBedsController };
