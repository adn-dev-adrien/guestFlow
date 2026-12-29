/**
 * The home's « Aujourd'hui » strip (specs/planning/dashboard-day-strip-and-key-figures.md rules 6-7): four counts and the words
 * that go with them, all written here so the client only renders. Pure.
 *
 * `events` are the day's events as `GET /api/planning/today` builds them: only a stay's (`reservation` set, no `pluginId`) is counted,
 * so a tile drawn on the home and its count never disagree. `inHouse` is `{ stays, guests }` for tonight, `properties` the logements.
 * `stays` (specs/planning/dashboard-on-site-list-and-phone-scroll.md rule 4) are the rows behind `inHouse`, their property already
 * named; they go on the `guests` entry, ordered by property then id. Left out (reception, rule 8), the entry has no `stays` key.
 */

const many = (n) => n > 1;

// « 0 faite · 2 à venir », « toutes faites », « aucune » — `forms` carries the feminine or masculine words.
function progressCaption(done, total, forms) {
  if (total === 0) return forms.none;
  if (done === total) return forms.all;
  return `${done} ${many(done) ? forms.donePlural : forms.done} · ${total - done} à venir`;
}

const ARRIVALS = { none: 'aucune', all: 'toutes faites', done: 'faite', donePlural: 'faites' };
const DEPARTURES = { none: 'aucun', all: 'tous faits', done: 'fait', donePlural: 'faits' };

const clientNameOf = (row) => `${row.lastName || ''} ${row.firstName || ''}`.trim()
  || String(row.icalOriginalSummary || '').trim()
  || `Réservation #${row.reservationId}`;

function onSiteStays(rows) {
  return rows
    .map((row) => ({ reservationId: row.reservationId, clientName: clientNameOf(row), propertyName: row.propertyName, guests: row.guests }))
    .sort((a, b) => a.propertyName.localeCompare(b.propertyName, 'fr') || a.reservationId - b.reservationId);
}

function daySummary({ events = [], inHouse = { stays: 0, guests: 0 }, properties = 0, stays }) {
  const ofKind = (kind) => events.filter((e) => e.kind === kind && e.reservation && !e.pluginId);
  const progress = (list, forms) => progressCaption(list.filter((e) => e.done).length, list.length, forms);
  const arrivals = ofKind('arrival');
  const departures = ofKind('departure');
  return [
    { key: 'arrivals', label: 'Arrivées', count: arrivals.length, caption: progress(arrivals, ARRIVALS) },
    { key: 'departures', label: 'Départs', count: departures.length, caption: progress(departures, DEPARTURES) },
    { key: 'inHouse', label: 'Séjours en cours', count: inHouse.stays, caption: `sur ${properties} logement${many(properties) ? 's' : ''}` },
    { key: 'guests', label: 'Sur place', count: inHouse.guests, caption: `personne${many(inHouse.guests) ? 's' : ''} ce soir`, ...(stays && { stays: onSiteStays(stays) }) },
  ];
}

module.exports = { daySummary };
