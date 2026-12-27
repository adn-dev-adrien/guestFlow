// What the iCal sync engine asks about a grouped listing's calendar (specs/platforms/grouped-platform-listings.md rules 7-10, 13):
// which properties it judges, whether it may import at all, and how an imported stay becomes the composed fiche of the listing.

const { registry } = require('../../settings/ports/pluginHost');

const PLUGIN_ID = 'domain-privatization';
const PLUGIN_OFF = 'Le module Privatisation est désactivé : cette annonce ne peut pas être importée.';
const TOO_FEW = 'Moins de deux logements : cette annonce ne bloque plus rien.';

function createIcalListingSyncModel(database) {
  const memberIdsOfListing = (listingId) => database.prepare('SELECT propertyId FROM ical_listing_properties WHERE listingId = ? ORDER BY propertyId').all(Number(listingId)).map((r) => r.propertyId);

  const model = {
    // The properties a calendar's events are judged against: the listing's members, else the calendar's own property.
    memberIds(source) {
      return source.listingId ? memberIdsOfListing(source.listingId) : [Number(source.propertyId)];
    },

    // Rule 7 — a listing calendar that could not hold the other properties imports nothing: → the sentence the status line shows, or null.
    refusal(source) {
      if (!source.listingId) return null;
      if (memberIdsOfListing(source.listingId).length < 2) return TOO_FEW;
      return registry.isLive(PLUGIN_ID) ? null : PLUGIN_OFF;
    },

    // Every stay of the listing's calendars, for the sync to leave out of "other origins" (rule 10).
    ownReservationIds(sourceId) {
      return database.prepare("SELECT id FROM read_reservations WHERE sourceIcalSourceId = ? AND kind = 'reservation'").all(Number(sourceId)).map((r) => r.id);
    },

    // Rules 8, 9 — the stay becomes the composed fiche (mode `multi`) of the listing's properties, saved by the core's own save as the SDK's core services do:
    // the party of the feed is placed by the server (`autoPlace`), the dates are not judged against the other properties (an overlap is flagged by the sync,
    // never refused), and the stay stays pristine (`syncOwned`). → { ok, message }.
    compose(reservationId, listingId) {
      const reservations = require('../../reservations/models/reservationsModel');
      const { toUpdateBody } = require('../../reservations/utils/reservationUpdateBody');
      const { performUpdate } = require('../../reservations/controllers/reservationsUpdateController');
      const current = reservations.getByIdWithDetails(Number(reservationId));
      if (!current || current.kind !== 'reservation') return { ok: false, message: 'Réservation introuvable' };
      const autoEnabled = new Set(database.prepare('SELECT id FROM read_options WHERE COALESCE(autoEnabled, 0) = 1').all().map((o) => o.id));
      const body = {
        ...toUpdateBody(current, autoEnabled),
        stayComposition: {
          plugin: PLUGIN_ID, mode: 'multi', autoPlace: true, properties: memberIdsOfListing(listingId).map((propertyId) => ({ propertyId, occupied: true })),
        },
      };
      let result;
      // A save that throws must not undo the whole sync (its transaction holds every other event): the stay stays on the lead, flagged, like a refusal.
      try {
        result = performUpdate(Number(reservationId), body, { syncOwned: true, unlockPast: true });
      } catch (err) {
        return { ok: false, message: (err && err.message) || 'Composition refusée' };
      }
      return result.status === 200 ? { ok: true } : { ok: false, message: (result.body && result.body.error) || 'Composition refusée' };
    },
  };
  return model;
}

module.exports = { create: createIcalListingSyncModel };
