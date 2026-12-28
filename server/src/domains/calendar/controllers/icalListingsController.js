// Grouped platform listings (specs/platforms/grouped-platform-listings.md §4.3) — thin handlers over icalListingsModel and the listing side of propertyIcalModel.

const listings = require('../models/icalListingsModel');
const priceGrid = require('../models/icalListingPriceGridModel');
const propertyIcal = require('../models/propertyIcalModel');
const { exportUrl } = require('./icalController');

function respond(res, result, { shape = (data) => data } = {}) {
  if (result && result.error) {
    const { error, code, field } = result;
    return res.status(result.status || 400).json({ error, ...(code ? { code } : {}), ...(field ? { field } : {}) });
  }
  if (result.status === 204) return res.status(204).end();
  return res.status(result.status || 200).json(shape(result.data));
}

// The listing as the client reads it: the stored token becomes the link, the platform lines are `sources`.
const withUrl = (req) => ({ token, ...listing }) => ({ ...listing, exportUrl: exportUrl(req, token) });

const list = (req, res) => res.json(listings.list().map(withUrl(req)));
const create = (req, res) => respond(res, listings.create(req.body), { shape: withUrl(req) });
const update = (req, res) => respond(res, listings.update(Number(req.params.id), req.body), { shape: withUrl(req) });
const remove = (req, res) => respond(res, listings.remove(Number(req.params.id)));

function regenerateToken(req, res) {
  const token = listings.regenerateToken(Number(req.params.id));
  if (!token) return res.status(404).json({ error: 'Annonce groupée introuvable.', code: 'LISTING_NOT_FOUND' });
  return res.json({ token, url: exportUrl(req, token) });
}

function withListing(req, res, run) {
  const listing = listings.get(Number(req.params.id));
  if (!listing) return res.status(404).json({ error: 'Annonce groupée introuvable.', code: 'LISTING_NOT_FOUND' });
  return run(listing);
}

const saveSource = (req, res) => withListing(req, res, (listing) => respond(res,
  propertyIcal.createSource(listing.leadPropertyId, { ...req.body, platformKey: req.params.platformKey }, listing.id)));

function removeSource(req, res) {
  return withListing(req, res, (listing) => {
    const source = listings.sourceOf(listing.id, req.params.platformKey);
    if (!source) return res.status(404).json({ error: 'Connexion iCal introuvable.' });
    return respond(res, propertyIcal.removeSource(listing.leadPropertyId, source.id, listing.id));
  });
}

async function syncSource(req, res) {
  const listing = listings.get(Number(req.params.id));
  if (!listing) return res.status(404).json({ error: 'Annonce groupée introuvable.', code: 'LISTING_NOT_FOUND' });
  const source = listings.sourceOf(listing.id, req.params.platformKey);
  if (!source) return res.status(404).json({ error: 'Connexion iCal introuvable.' });
  return respond(res, await propertyIcal.syncOne(listing.leadPropertyId, source.id, listing.id));
}

// Prices to type on the platforms (specs/platforms/grouped-listing-price-grid.md §4.3).
const NOT_FOUND = { error: 'Annonce groupée introuvable.', code: 'LISTING_NOT_FOUND' };
const getPriceGrid = (req, res) => {
  const grid = priceGrid.get(req.params.id);
  return grid ? res.json(grid) : res.status(404).json(NOT_FOUND);
};
const markPricesReported = (req, res) => {
  const grid = priceGrid.markReported(req.params.id, req.body && req.body.stamp);
  if (!grid) return res.status(404).json(NOT_FOUND);
  return grid.error ? res.status(grid.status).json({ error: grid.error, code: grid.code }) : res.json(grid);
};

// The « Plateformes & iCal » tab of a property: the listings it belongs to (rule 3).
const ofProperty = (req, res) => res.json(listings.forProperty(Number(req.params.id)));

module.exports = {
  list, create, update, remove, regenerateToken, saveSource, removeSource, syncSource, ofProperty, getPriceGrid, markPricesReported,
};
