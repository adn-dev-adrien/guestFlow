/**
 * Laundry drop-off controller — `PUT /api/laundry/drop-off/:date`.
 *
 * The operator reads the quantity of each item going to the laundry and types THAT figure; this
 * controller derives the signed difference to the computed quantity and stores it in the manual line of
 * the trip (`laundry_trip_manual_additions`, unchanged). The reception reaches it like the former
 * manual-additions PUT; an extra trip's card is editable too, a skipped trip's is not.
 *
 * Spec: specs/linen/laundry-inline-quantities.md §3 rules 4, 5, 7, 10 and §4.3.
 */

const { createSchedule } = require('./laundrySchedule');
const { createTripLedger, makeBlockBuilders, floorBlock, BLOCK_KEYS } = require('./laundryTripLedger');
const { outsideWindow } = require('./entryDate');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_COUNT = 999;

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const INVALID_DATE = { error: 'Date attendue au format YYYY-MM-DD.', code: 'INVALID_DATE' };
const INVALID_COUNTS = { error: `Quantités attendues : un entier de 0 à ${MAX_COUNT} par type de linge.`, code: 'INVALID_COUNTS' };
const NOT_A_TRIP = { error: 'Ce jour n’est pas un voyage de blanchisserie.', code: 'NOT_A_LAUNDRY_TRIP' };
const TRIP_SKIPPED = { error: 'Ce voyage n’est pas réalisé : aucune quantité à modifier.', code: 'LAUNDRY_TRIP_SKIPPED' };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const isValidTarget = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= MAX_COUNT);

function validCounts(counts) {
  if (!isPlainObject(counts)) return false;
  const keys = Object.keys(counts);
  return keys.length > 0 && keys.every((k) => BLOCK_KEYS.includes(k) && isValidTarget(counts[k]));
}

function createController({
  manualAdditionsModel: manual,
  scheduleModel,
  extraTripsModel: trips,
  skipsModel: skips,
  laundryModel: laundry,
}) {
  return {
    /**
     * PUT /api/laundry/drop-off/:date — body `{ counts: { doubleBeds: 5, largeTowels: null } }`: the totals
     * to bring (`null` = back to the computed quantity, absent = untouched). Answers
     * `{ dropOff, dropOffComputed, manualAddition }`: the figures the card now shows.
     */
    set(req, res) {
      const date = req.params && req.params.date;
      if (!isValidIsoDate(date)) return res.status(400).json(INVALID_DATE);
      const own = manual.get(date);
      const outside = outsideWindow(date, { stored: BLOCK_KEYS.some((k) => own[k] !== 0) });
      if (outside) return res.status(400).json(outside);
      const counts = req.body && req.body.counts;
      if (!validCounts(counts)) return res.status(400).json(INVALID_COUNTS);

      const skippedDates = new Set(skips.listAll());
      const ledger = createTripLedger({
        schedule: createSchedule(scheduleModel.listAll()),
        skippedDates,
        extraTrips: trips.listAll(),
        ...makeBlockBuilders({ laundryModel: laundry, laundryManualAdditionsModel: manual }),
      });
      if (!ledger.isTrip(date)) return res.status(409).json(ledger.isRegular(date) ? TRIP_SKIPPED : NOT_A_TRIP);

      const raw = ledger.rawDropOffWithout(date, own);
      const computed = floorBlock(raw);
      const shown = (k, line) => Math.max(0, raw[k] + line[k]);
      const changes = {};
      for (const [k, target] of Object.entries(counts)) {
        if (target === null) changes[k] = 0;
        else if (target === shown(k, own)) continue;
        else changes[k] = target === 0 ? -Math.max(0, raw[k]) : target - raw[k];
      }
      const line = Object.keys(changes).length > 0 ? manual.merge(date, changes) : own;
      return res.json({
        dropOff: Object.fromEntries(BLOCK_KEYS.map((k) => [k, shown(k, line)])),
        dropOffComputed: computed,
        manualAddition: BLOCK_KEYS.some((k) => line[k] !== 0) ? line : null,
      });
    },
  };
}

module.exports = { create: createController };
