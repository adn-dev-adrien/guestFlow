/**
 * « Réservations à compléter » (specs/platforms/mail-intake-on-ical-arrival.md rules 7-9) — the iCal stays nobody filled,
 * minus those a live plugin already speaks of.
 *
 *   get → { items: [{ reservationId, platform, propertyName, startDate, endDate, canAcknowledge }] } — GET /api/dashboard/unfilled-stays, read by the home card and by « À traiter ».
 *   acknowledge → { ok: true } — POST /api/dashboard/unfilled-stays/:reservationId/acknowledge (rule 10): 404 not listed, 409 before 24 h.
 */

const database = require('../../../database');
const pluginRegistry = require('../../../plugins/sdk/registry');
const { listUnfilledIcalStays, isAcknowledged, acknowledgeUnfilledStay } = require('../../reservations/models/unfilledIcalStaysModel');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const { todayIso } = require('../../../shared/localDate');

function buildController({ db = database, registry = pluginRegistry, logger = console } = {}) {
  function spokenFor(reservationId) {
    return registry.all()
      .filter((record) => !record.failed && record.staySpokenFor && registry.isLive(record.id))
      .some((record) => {
        try {
          return Boolean(record.staySpokenFor(reservationId));
        } catch (err) {
          logger.warn(`[plugin:${record.id}] staySpokenFor failed: ${err.message}`);
          return false;
        }
      });
  }

  const listed = () => listUnfilledIcalStays(db, todayIso()).filter((stay) => !spokenFor(stay.reservationId));

  return {
    get(req, res) {
      return res.json({ items: listed().map((stay) => ({ ...stay, platform: platformDisplayName(stay.platform) })) });
    },
    acknowledge(req, res) {
      const id = Number(req.params.reservationId);
      if (isAcknowledged(db, id)) return res.json({ ok: true });
      const stay = listed().find((item) => item.reservationId === id);
      if (!stay) return res.status(404).json({ error: 'NOT_FOUND' });
      if (!stay.canAcknowledge) return res.status(409).json({ error: 'TOO_EARLY' });
      acknowledgeUnfilledStay(db, id);
      return res.json({ ok: true });
    },
  };
}

const { get, acknowledge } = buildController();
module.exports = { buildController, get, acknowledge };
