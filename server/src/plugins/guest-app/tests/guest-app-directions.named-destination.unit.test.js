// specs/guest-app/guest-app-come-to-estate.md rule 9 — the estate's named route: Google carries the name and the place id, Plans the position; the links of the
// places stay byte-identical.
const test = require('node:test');
const assert = require('node:assert/strict');

const { directionsLinks, namedDirectionsLinks } = require('../directions');

const ESTATE = {
  name: 'Domaine Solio, Satillieu', lat: 45.1615892, lng: 4.6299588, placeId: 'ChIJQ54WMBRt9UcR9apn9d21DnM',
};

test('rule 9: with a place id, Google gets the encoded name and the id; the Google Maps scheme the name; Plans the position', () => {
  assert.deepEqual(namedDirectionsLinks(ESTATE), {
    google: 'https://www.google.com/maps/dir/?api=1&destination=Domaine%20Solio%2C%20Satillieu&destination_place_id=ChIJQ54WMBRt9UcR9apn9d21DnM&travelmode=driving',
    googleApp: 'comgooglemaps://?daddr=Domaine%20Solio%2C%20Satillieu&directionsmode=driving',
    appleApp: 'maps://?daddr=45.1615892,4.6299588&dirflg=d',
  });
});

test('rule 9: without a place id the position leads everywhere, since a name alone may be ambiguous', () => {
  assert.deepEqual(namedDirectionsLinks({ ...ESTATE, placeId: '' }), {
    google: 'https://www.google.com/maps/dir/?api=1&destination=45.1615892,4.6299588&travelmode=driving',
    googleApp: 'comgooglemaps://?daddr=45.1615892,4.6299588&directionsmode=driving',
    appleApp: 'maps://?daddr=45.1615892,4.6299588&dirflg=d',
  });
});

test('rule 9: a name with reserved characters is encoded, never injected', () => {
  const { google } = namedDirectionsLinks({ ...ESTATE, name: 'A&B #1 ?x=y', placeId: 'abcdefghij' });
  assert.match(google, /destination=A%26B%20%231%20%3Fx%3Dy&destination_place_id=abcdefghij&/);
});

test('rule 9: the links of a place do not change', () => {
  assert.deepEqual(directionsLinks({ lat: 45.1, lng: 4.6 }), {
    google: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6&travelmode=driving',
    googleApp: 'comgooglemaps://?daddr=45.1,4.6&directionsmode=driving',
    appleApp: 'maps://?daddr=45.1,4.6&dirflg=d',
  });
});
