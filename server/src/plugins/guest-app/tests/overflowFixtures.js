// Shared fixture of the overflow lodging suites (specs/guest-app/guest-app-party-and-beds.md section D). Not a test file: an overflow lodging « Annexe Granja » (2 guests, 1 double bed,
// 120 €/night, tourist tax) named by every lodging of the guest suites, plus the helpers of the party suites.
const fx = require('./guestArrivalFixtures');

const { db } = fx;
const ANNEX = 9890;

function seedAnnex() {
  db.prepare(`INSERT OR IGNORE INTO properties (id, name, maxGuests, depositEnabled, defaultCheckIn, defaultCheckOut, latestCheckIn, earliestCheckIn, latestCheckOut, cleaningHours,
    touristTaxMode, touristTaxPerDayPerPerson)
    VALUES (?, 'Annexe Granja', 2, 0, '16:00', '10:00', '20:00', '10:00', '13:00', 3, 'per_day_per_person', 1.5)`).run(ANNEX);
  db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 120)").run(ANNEX);
}

/** Names the overflow lodging for `propertyId` in the Studio's values (rule 32). */
function nameAnnex(propertyId, { description = { fr: 'Chambre indépendante avec salle de bain privative', en: 'Independent room with a private bathroom' } } = {}) {
  seedAnnex();
  require('../models/lodgingsModel')(db).save(propertyId, { overflowLodgingId: String(ANNEX), overflowDescription: description });
}

module.exports = { ...fx, ANNEX, nameAnnex, seedAnnex };
