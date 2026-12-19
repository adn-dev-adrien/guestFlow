// @ts-check
// API seed helpers (specs/tech/e2e-playwright-smoke-suite.md §4.3). Each helper wraps a Playwright
// `request` context call against the real /api/* surface so the helper exercises the same
// validation + serialisation path the UI hits. Use this when the spec depends on the API
// contract being correct end-to-end. For pure UI surfacing of pre-existing state, prefer
// `e2e/fixtures/dbSeed.js` (direct SQLite writes).

const { request } = require('@playwright/test');
const path = require('path');

// Hit the API through the client dev proxy so the cached storageState cookie — bound to that
// origin by globalSetup — gets sent. Hitting the backend directly at `127.0.0.1:4000` would
// silently drop the cookie and every call would 401.
const { CLIENT_URL: SERVER_URL, API_TIMEOUT } = require('../clientUrl');
const STORAGE_STATE = path.join(__dirname, '..', '.auth', 'admin.json');

async function withRequest(fn) {
  const ctx = await request.newContext({ baseURL: SERVER_URL, storageState: STORAGE_STATE, timeout: API_TIMEOUT });
  try {
    return await fn(ctx);
  } finally {
    await ctx.dispose();
  }
}

async function createClient({ firstName = 'Jean', lastName = 'Dupont', email = '', phone = '' } = {}) {
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/clients', { data: { firstName, lastName, email, phone, allowDuplicate: true } });
    if (!res.ok()) throw new Error(`createClient failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

async function createProperty({
  name = 'Test Property',
  address = '1 rue de test',
  city = 'Cassis',
  postalCode = '13260',
  defaultCheckIn = '15:00',
  defaultCheckOut = '10:00',
  defaultCautionAmount = 500,
  basePrice = 100,
  capacityAdults = 4,
  capacityChildren = 2,
  maxGuests = undefined,
  singleBeds = undefined,
  doubleBeds = undefined,
} = {}) {
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/properties', {
      data: { name, address, city, postalCode, defaultCheckIn, defaultCheckOut,
        defaultCautionAmount, basePrice, capacityAdults, capacityChildren, maxGuests, singleBeds, doubleBeds },
    });
    if (!res.ok()) throw new Error(`createProperty failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

async function createReservation({
  propertyId, clientId,
  startDate, endDate,
  adults = 2, children = 0, teens = 0, babies = 0,
  singleBeds = 0, doubleBeds = 0, babyBeds = 0,
  checkInTime = '15:00', checkOutTime = '10:00',
  platform = 'direct',
  customPrice = null,
  notes = '',
  kind = 'reservation',
} = {}) {
  if (!propertyId || !clientId || !startDate || !endDate) {
    throw new Error('createReservation requires propertyId + clientId + startDate + endDate');
  }
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/reservations', {
      data: { propertyId, clientId, startDate, endDate, adults, children, teens, babies,
        singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, customPrice,
        notes, kind, reservationOptions: [], reservationResources: [], reservationCustomOptions: [],
        reservationNights: [] },
    });
    if (!res.ok()) throw new Error(`createReservation failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

async function createIcalSource({
  propertyId, name = 'Test feed', url = 'https://example.test/feed.ics',
  platformKey = 'direct', platformLabel = 'Test', disabled = false,
} = {}) {
  if (!propertyId) throw new Error('createIcalSource requires propertyId');
  return withRequest(async (ctx) => {
    const res = await ctx.post(`/api/properties/${propertyId}/ical-sources`, {
      data: { name, url, platformKey, platformLabel, disabled },
    });
    if (!res.ok()) throw new Error(`createIcalSource failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

/**
 * An hourly-SCHEDULED resource (`showsPlanningCard` + `per_hour`) — the « Bain nordique » shape.
 * Sold by the hour on the fiche, placed on real slots during the arrival SAS
 * (specs/resources/hourly-resource-quantity-and-sas-scheduling.md). Every guests' rate is explicit
 * (specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 2): the following hours default to the
 * first hour, as the migration fills them. `soldOutside` makes it « Vendable hors séjour » with an outside grid
 * equal to the guests' rates, week and weekend: an outside client (a walk-in) can only be booked on a band that
 * has an outside price (same spec, rule 2 and decision K9).
 */
async function createHourlyResource({
  name = 'Bain nordique E2E',
  propertyIds = [],
  price = 30,
  quantity = 1,
  slotDuration = 60,
  minimumUsageMinutes = 60,
  openTime = '11:00',
  closeTime = '22:00',
  turnoverMinutes = 15,
  hourlyEveningStart = '20:00',
  hourlyEveningRate = 50,
  hourlyNextDayRate = price,
  hourlyNextEveningRate = hourlyEveningRate,
  heatUpMinutes = 0,
  heatRetentionMinutes = 0,
  soldOutside = false,
} = {}) {
  const outside = soldOutside ? {
    sellableExternally: true,
    hourlyExternalDayRate: price, hourlyExternalNextDayRate: hourlyNextDayRate,
    hourlyExternalEveningRate: hourlyEveningRate, hourlyExternalNextEveningRate: hourlyNextEveningRate,
    hourlyExternalWeekendDayRate: price, hourlyExternalWeekendNextDayRate: hourlyNextDayRate,
    hourlyExternalWeekendEveningRate: hourlyEveningRate, hourlyExternalWeekendNextEveningRate: hourlyNextEveningRate,
  } : {};
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/resources', {
      data: {
        name, propertyIds, price, quantity, priceType: 'per_hour', isComplex: true,
        showsPlanningCard: true, slotDuration, minimumUsageMinutes, openTime, closeTime,
        openDays: [0, 1, 2, 3, 4, 5, 6], turnoverMinutes,
        hourlyEveningStart, hourlyEveningRate, hourlyNextDayRate, hourlyNextEveningRate,
        heatUpMinutes, heatRetentionMinutes, ...outside,
      },
    });
    if (!res.ok()) throw new Error(`createHourlyResource failed: ${res.status()} ${await res.text()}`);
    // `POST /api/resources` answers `{ id }` only — merge the payload back so callers can locate the
    // card by name without a second round-trip (and without silently filtering on `undefined`).
    return { ...(await res.json()), name, price, quantity };
  });
}

// An article sold at the counter to someone with no stay (« Vendable hors séjour »), at the external customer's VAT of its class
// (specs/sas/outside-booking-sas.md rule 11, owner Q-C11).
async function createCounterArticle({ title, price = 6.5, vatClass = 'drinks', externalVatRate = 20 } = {}) {
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/options', {
      data: { title, price, priceType: 'per_stay', propertyIds: [], sellableExternally: true, vatClass, externalVatRate },
    });
    if (!res.ok()) throw new Error(`createCounterArticle failed: ${res.status()} ${await res.text()}`);
    return { ...(await res.json()), title, price };
  });
}

// A quote (a devis, not yet a stay) through the API the back-office uses.
async function createDevis({ propertyId, clientId, startDate, endDate, adults = 2 } = {}) {
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/devis', {
      data: { propertyId, clientId, startDate, endDate, adults, children: 0, babies: 0, platform: 'direct', checkInTime: '15:00', checkOutTime: '10:00', selectedOptions: [], customOptions: [], selectedResources: [] },
    });
    if (!res.ok()) throw new Error(`createDevis failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

module.exports = {
  createDevis,
  withRequest,
  createCounterArticle,
  createClient,
  createProperty,
  createReservation,
  createIcalSource,
  createHourlyResource,
};
