// Fictional dataset of the public demo (specs/hosting/public-demo-mode.md §3.B).
//
// Pure and deterministic: `buildDemoDataset({ seed, today })` always returns the same plan for the same
// inputs. It decides WHAT exists; the writer (scripts/seed-demo.js) creates it through the real API, so
// prices come from the real engine and availability from the real overlap check.
//
// Nothing here may resemble a real person: e-mails are on example.com (RFC 2606), phones sit in the
// range reserved for fiction (01 99 00 xx xx), streets are made up.

const DEFAULT_SEED = 20260928;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_NAMES = [
  'Camille', 'Léa', 'Hugo', 'Chloé', 'Louis', 'Manon', 'Jules', 'Inès', 'Arthur', 'Zoé', 'Gabriel',
  'Lina', 'Raphaël', 'Jade', 'Nathan', 'Alice', 'Paul', 'Emma', 'Tom', 'Rose', 'Victor', 'Anna',
  'Martin', 'Lucie', 'Simon', 'Clara', 'Théo', 'Margaux', 'Antoine', 'Juliette',
];
const LAST_NAMES = [
  'Varenne', 'Delorme', 'Castel', 'Aubertin', 'Morvan', 'Martinval', 'Durandeau', 'Beaufossé', 'Clairmont',
  'Rivenoire', 'Vaulhac', 'Montaubris', 'Serrevieille', 'Castagnol', 'Brunelière', 'Fontclaire',
  'Pradelune', 'Roquemaure', 'Valbrune', 'Chênedor', 'Mirabel', 'Aubrac', 'Lestrange',
  'Boisfleuri', 'Pierrefeu',
];
const STREETS = [
  'rue des Tilleuls fictifs', 'chemin du Moulin imaginaire', 'avenue des Essais',
  'impasse de l\'Exemple', 'place du Hameau démo', 'allée des Sources', 'route de Nulle-Part',
];
const CITIES = [
  ['Villefictive', '99100'], ['Montdémo', '99200'], ['Saint-Exemple', '99300'],
  ['Val-des-Essais', '99400'], ['Bourg-Imaginaire', '99500'],
];

// `bathStart`: one hour per lodging, so two stays never want the single bath at once. `aroundToday`: a stay
// placed by its offset from today, so the demo always has a departure, an arrival and guests on site.
const PROPERTIES = [
  { key: 'gite', name: 'Le Gîte du Four', capacityAdults: 6, capacityChildren: 2, basePrice: 120,
    high: 165, defaultCheckIn: '16:00', defaultCheckOut: '10:00', stayNights: [2, 7], gapNights: [3, 16],
    bathStart: '10:00', aroundToday: [-4, 0] },
  { key: 'cabane', name: 'La Cabane perchée', capacityAdults: 2, capacityChildren: 0, basePrice: 95,
    high: 130, defaultCheckIn: '17:00', defaultCheckOut: '11:00', stayNights: [1, 4], gapNights: [3, 14],
    bathStart: '19:00', aroundToday: [0, 2] },
  { key: 'roulotte', name: 'La Roulotte', capacityAdults: 2, capacityChildren: 2, basePrice: 85,
    high: 115, defaultCheckIn: '16:00', defaultCheckOut: '10:30', stayNights: [2, 5], gapNights: [4, 18],
    bathStart: '13:00' },
  { key: 'lodge', name: 'Le Lodge des Prés', capacityAdults: 4, capacityChildren: 1, basePrice: 140,
    high: 190, defaultCheckIn: '16:00', defaultCheckOut: '10:00', stayNights: [2, 7], gapNights: [3, 16],
    bathStart: '16:00', aroundToday: [-2, 3] },
];

const OPTIONS = [
  { key: 'menage', title: 'Ménage de fin de séjour', description: 'Nous nous occupons de tout le jour du départ.', priceType: 'per_stay', price: 45 },
  { key: 'panier', title: 'Panier du terroir', description: 'Produits de producteurs voisins, livré à l\'arrivée.', priceType: 'per_stay', price: 38 },
  { key: 'bois', title: 'Panier de bois', description: 'Pour le poêle ou le brasero.', priceType: 'per_stay', price: 15 },
  { key: 'velo', title: 'Location de vélo', description: 'Vélo à assistance électrique, casque fourni.', priceType: 'per_night', price: 25 },
];

const RESOURCE = { name: 'Bain nordique', price: 30, quantity: 1 };

// Platform mix, weighted: the direct channel first, then the three big OTAs and Gîtes de France.
const PLATFORMS = [
  ['direct', 34], ['Airbnb', 24], ['Booking', 20], ['GitesDeFrance', 14], ['Abritel', 8],
];

const DAY = 24 * 60 * 60 * 1000;
const iso = (date) => date.toISOString().slice(0, 10);
const addDays = (isoDate, n) => iso(new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * DAY));

// The day after the arrival, or the arrival evening of a one-night stay.
function bathSession(property, startDate, endDate, hours) {
  const nextDay = addDays(startDate, 1);
  const [h, m] = property.bathStart.split(':');
  return { date: nextDay < endDate ? nextDay : startDate, start: property.bathStart, end: `${Number(h) + hours}:${m}`, hours };
}

function buildDemoDataset({ seed = DEFAULT_SEED, today, clientCount = 60, monthsBack = 12, monthsAhead = 6 } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ''))) throw new Error('buildDemoDataset: today must be YYYY-MM-DD');
  const rand = mulberry32(seed);
  const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const weighted = (pairs) => {
    const total = pairs.reduce((sum, [, w]) => sum + w, 0);
    let r = rand() * total;
    for (const [value, w] of pairs) { r -= w; if (r < 0) return value; }
    return pairs[pairs.length - 1][0];
  };

  const usedNames = new Set();
  const clients = [];
  while (clients.length < clientCount) {
    const firstName = pick(FIRST_NAMES);
    const lastName = pick(LAST_NAMES);
    if (usedNames.has(`${firstName} ${lastName}`)) continue;
    usedNames.add(`${firstName} ${lastName}`);
    const slug = `${firstName}.${lastName}`.normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z.]/g, '');
    const [city, postalCode] = pick(CITIES);
    clients.push({
      key: `c${clients.length + 1}`,
      firstName,
      lastName,
      email: `${slug}@example.com`,
      phone: `01 99 00 ${String(int(0, 99)).padStart(2, '0')} ${String(int(0, 99)).padStart(2, '0')}`,
      address: `${int(1, 60)} ${pick(STREETS)}`,
      city,
      postalCode,
    });
  }

  const start = addDays(today, -Math.round(monthsBack * 30.4));
  const end = addDays(today, Math.round(monthsAhead * 30.4));
  const stays = [];
  for (const property of PROPERTIES) {
    let cursor = addDays(start, int(0, 6));
    let anchor = property.aroundToday && property.aroundToday.map((offset) => addDays(today, offset));
    while (cursor < end) {
      let endDate = addDays(cursor, int(property.stayNights[0], property.stayNights[1]));
      if (anchor && endDate >= anchor[0]) {
        [cursor, endDate] = anchor;
        anchor = null;
      }
      if (endDate > end) break;
      const past = endDate < today;
      const ongoing = cursor <= today && endDate >= today;
      const platform = weighted(PLATFORMS);
      // Only a direct booking is cancelled from GuestFlow; a platform one is cancelled on the platform.
      const cancelled = platform === 'direct' && !ongoing && rand() < 0.08;
      const adults = Math.min(property.capacityAdults, int(1, property.capacityAdults));
      const children = property.capacityChildren ? int(0, property.capacityChildren) : 0;
      stays.push({
        key: `s${stays.length + 1}`,
        propertyKey: property.key,
        clientKey: pick(clients).key,
        startDate: cursor,
        endDate,
        adults,
        children,
        platform,
        optionKeys: platform === 'direct' ? OPTIONS.filter(() => rand() < 0.35).map((o) => o.key) : [],
        bath: platform === 'direct' && rand() < 0.3 ? bathSession(property, cursor, endDate, int(1, 2)) : null,
        linen: rand() < 0.7,
        breakfast: rand() < 0.3,
        depositPaid: past || ongoing || rand() < 0.7,
        balancePaid: past || (ongoing && rand() < 0.8),
        cancelled,
      });
      cursor = addDays(endDate, int(property.gapNights[0], property.gapNights[1]));
    }
  }

  // A few open quotes on future free dates are added by the writer from these candidates: it asks
  // the real availability check, so a quote never lands on a booked night.
  const devis = [];
  for (let i = 0; i < 6; i += 1) {
    const property = pick(PROPERTIES);
    const startDate = addDays(today, int(20, 150));
    devis.push({
      key: `d${i + 1}`,
      propertyKey: property.key,
      clientKey: pick(clients).key,
      startDate,
      endDate: addDays(startDate, int(2, 5)),
      adults: Math.min(property.capacityAdults, 2),
      children: 0,
    });
  }

  return {
    seed,
    today,
    establishment: { name: 'Le Hameau des Sources', email: 'contact@example.com', phone: '01 99 00 00 00',
      address: '12 chemin des Sources', postalCode: '99999', city: 'Val-des-Sources' },
    properties: PROPERTIES.map((p) => ({ ...p })),
    options: OPTIONS.map((o) => ({ ...o })),
    resource: { ...RESOURCE },
    clients,
    stays,
    devis,
  };
}

// Rule 19: a demo that is nearly empty is a failure.
const tooFewStays = (created, planned) => created < planned * 0.9;

module.exports = { buildDemoDataset, DEFAULT_SEED, addDays, tooFewStays };
