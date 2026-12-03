/**
 * The links behind every « Itinéraire » of the guest app (specs/guest-app/guest-app-local-amenities.md rule 7, booklet rule 18
 * `place`). Pure. The destination is the coordinates, or the address when a booklet place has no coordinates.
 * `google` is the web URL (it opens the installed navigation app on Android and works anywhere); `googleApp` and
 * `appleApp` are the URL schemes the app tries on Apple devices, Google Maps first, then Plans.
 */
function directionsLinks({ lat, lng, address }) {
  const target = Number.isFinite(lat) && Number.isFinite(lng) ? `${lat},${lng}` : encodeURIComponent(address);
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${target}&travelmode=driving`,
    googleApp: `comgooglemaps://?daddr=${target}&directionsmode=driving`,
    appleApp: `maps://?daddr=${target}&dirflg=d`,
  };
}

/**
 * specs/guest-app/guest-app-come-to-estate.md rule 9 — the estate's route. Google gets the name, and its place id when one is set (the web
 * URL carries it; the Google Maps scheme takes the name only); without a place id the position leads, since a name alone may be ambiguous.
 * Plans always gets the position, never the name.
 */
function namedDirectionsLinks({
  name, lat, lng, placeId = '',
}) {
  const position = `${lat},${lng}`;
  const named = encodeURIComponent(name);
  return {
    google: placeId
      ? `https://www.google.com/maps/dir/?api=1&destination=${named}&destination_place_id=${encodeURIComponent(placeId)}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${position}&travelmode=driving`,
    googleApp: `comgooglemaps://?daddr=${placeId ? named : position}&directionsmode=driving`,
    appleApp: `maps://?daddr=${position}&dirflg=d`,
  };
}

module.exports = { directionsLinks, namedDirectionsLinks };
