#!/usr/bin/env node
/*
 * Builds the public demo database from nothing (specs/hosting/public-demo-mode.md §3.B).
 *
 *   node scripts/seed-demo.js [--db <path>] [--seed <n>] [--today YYYY-MM-DD] [--photos <dir>]
 *
 * The target comes from --db only (default server/demo-data/guestflow-demo.db), never from DB_PATH: the file is
 * DELETED and recreated, and an existing file without the demo account is refused, untouched. The
 * script then starts the real server in demo mode on a free loopback port, signs in as the demo
 * account and creates everything through the API, as the UI would: prices come from the pricing
 * engine, availability from the real overlap check. What the API refuses is reported and skipped.
 *
 * --photos: a folder of images, attached to the lodgings in alphabetical order.
 */

// « Today » is the server's, whatever the host's zone: a payment dated tomorrow would be refused.
require('../src/shared/serverTimezone').applyServerTimezone();

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    args[key.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[(i += 1)] : true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const SERVER_DIR = path.join(__dirname, '..');
const DB_PATH = path.resolve(typeof args.db === 'string' ? args.db : path.join(SERVER_DIR, 'demo-data', 'guestflow-demo.db'));
const SEED = args.seed ? Number(args.seed) : undefined;
const PHOTOS_DIR = args.photos ? path.resolve(args.photos) : null;

// Before any module that opens the database or resolves where uploads and secrets live.
process.env.GUESTFLOW_DEMO = '1';
process.env.DB_PATH = DB_PATH;
delete process.env.PERSISTENT_DB;

const { installOutboundGuard, applyDemoEnv, DEMO_CREDENTIALS } = require('../src/shared/demoMode');
const { buildDemoDataset, addDays, tooFewStays } = require('../src/shared/demoDataset');
const { isDemoDatabase } = require('../src/domains/settings/utils/demoDatabase');

installOutboundGuard();

// Rule 17 — the plugins that work without any outside service, when the instance ships them.
// Not `tariff-recipes`: it ships the real tariffs of a real establishment.
const DEMO_PLUGINS = ['sas', 'linen', 'hourly-resources', 'accounting-export', 'stay-invoices', 'gift-vouchers', 'promo-codes'];

function localIsoToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Rule 13 — only ever a demo database is replaced. Its own uploads go with it.
function removeDemoDatabase() {
  if (fs.existsSync(DB_PATH) && !isDemoDatabase(DB_PATH)) {
    throw new Error(`${DB_PATH} is not a demo database (no ${DEMO_CREDENTIALS.email} account): refused, left untouched.`);
  }
  applyDemoEnv(DB_PATH);
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(DB_PATH + suffix, { force: true });
  fs.rmSync(path.join(`${DB_PATH}.data`, 'uploads'), { recursive: true, force: true });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function startServer(port) {
  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'src', 'index.js')], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH,
      GUESTFLOW_DEMO: '1',
      HTTPS_ENABLED: 'false',
      API_RATELIMIT_MAX: '100000',
      GUESTFLOW_LISTEN_HOST: '127.0.0.1',
      GUESTFLOW_PROXY_SECRET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.logs = () => log;
  return child;
}

async function waitForServer(base, child) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited during boot:\n${child.logs()}`);
    try {
      const res = await fetch(`${base}/api/auth/options`);
      if (res.ok) return;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server did not start:\n${child.logs()}`);
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
}

function createApi(base) {
  let cookie = '';
  async function call(method, url, body) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    if (!res.ok) {
      const err = new Error(`${method} ${url} → ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      err.body = json;
      throw err;
    }
    return json;
  }
  return {
    get: (url) => call('GET', url),
    post: (url, body) => call('POST', url, body),
    put: (url, body) => call('PUT', url, body),
    patch: (url, body) => call('PATCH', url, body),
  };
}

// Written directly, before the server starts: the demo guard (rightly) refuses users and plugins over
// HTTP. The server creates the plugins' tables and runs their install hooks at its boot.
function prepareDemoDatabase() {
  const db = require('../src/db/bootstrap').bootstrap(require('../src/database'));
  const usersModel = require('../src/domains/settings/models/usersModel');
  const pluginsModel = require('../src/domains/settings/models/pluginsModel');
  const writes = require('../src/domains/settings/models/seedE2eWritesModel');
  const { hashPassword } = require('../src/domains/settings/utils/passwordHash');
  const { DEFAULT_ADMIN_EMAIL } = require('../src/domains/settings/constants/authDefaults');
  const { resolveDistDir, resolveMode } = require('../src/plugins/packageStore');

  const user = usersModel.createUser({
    email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password,
    firstName: 'Compte', lastName: 'Démo', roles: ['admin'],
  });
  writes.updateUsersPasswordHash(db, hashPassword(DEMO_CREDENTIALS.password), user.id);
  // The default administrator has a documented password: a public instance must not keep it.
  const defaultAdmin = usersModel.findByEmail(DEFAULT_ADMIN_EMAIL);
  if (defaultAdmin) usersModel.hardDelete(defaultAdmin.id);

  const distDir = resolveDistDir(process.env);
  const shippedDir = resolveMode(process.env, distDir) === 'packages' ? distDir : path.join(SERVER_DIR, 'src', 'plugins');
  const plugins = DEMO_PLUGINS.filter((plugin) => fs.existsSync(path.join(shippedDir, plugin)));
  for (const id of plugins) {
    pluginsModel.install(id);
    pluginsModel.markHooksPending(id);
  }
  writes.updateAppSettingsOnboardingCompletedAt(db);
  return plugins;
}

async function seed(api, plan, plugins, report) {
  const e = plan.establishment;
  await api.put('/api/settings', {
    company: { name: e.name, email: e.email, phone: e.phone, address: `${e.address}, ${e.postalCode} ${e.city}` },
  });

  // Direct stays are paid in two times, so the demo shows deposits and balances.
  await api.put('/api/settings', { directPayment: { depositEnabled: true } });

  const commissions = { Airbnb: 15.5, Booking: 17, Abritel: 8, GitesDeFrance: 18 };
  // Setting a colour upserts the platform, so it exists before its commission is set and before the
  // first stay is booked through it.
  for (const name of Object.keys(commissions)) {
    await api.put(`/api/platforms/${encodeURIComponent(name)}/color`, { color: '' });
  }
  const platformRows = await api.get('/api/platforms/with-commission');
  for (const row of Array.isArray(platformRows) ? platformRows : platformRows.platforms || []) {
    if (commissions[row.name] != null) {
      await api.put(`/api/platforms/${row.id}/commission`, { commissionPercent: commissions[row.name] });
    }
  }

  const optionIds = {};
  for (const option of plan.options) {
    const created = await api.post('/api/options', {
      title: option.title, description: option.description, priceType: option.priceType, price: option.price,
    });
    optionIds[option.key] = created.id;
  }

  // The linen and breakfast options are the app's own boot seeds, found by their engine type.
  const allOptions = await api.get('/api/options');
  const autoOption = (type) => ((Array.isArray(allOptions) ? allOptions : allOptions.options || [])
    .find((o) => o.autoOptionType === type) || {}).id;
  const linenId = autoOption('bed_linen');
  const breakfastId = autoOption('breakfast');
  // The boot seeds ship them at 0 €; the demo gives them the prices a gîte would charge.
  for (const [id, price] of [[linenId, 15], [breakfastId, 11]]) {
    const option = id && await api.get(`/api/options/${id}`);
    if (option) await api.put(`/api/options/${id}`, { ...option, price });
  }

  const propertyIds = {};
  const year = Number(plan.today.slice(0, 4));
  for (const p of plan.properties) {
    const guests = p.capacityAdults + p.capacityChildren;
    const created = await api.post('/api/properties', {
      name: p.name,
      maxGuests: guests,
      doubleBeds: Math.ceil(p.capacityAdults / 2),
      singleBeds: p.capacityChildren,
      defaultCheckIn: p.defaultCheckIn,
      defaultCheckOut: p.defaultCheckOut,
      basePriceIncludedGuests: guests,
      depositEnabled: 1,
      depositPercent: 30,
      depositDueDays: 7,
      balanceDaysBefore: 30,
      touristTaxPerDayPerPerson: 0.8,
    });
    const id = created.id;
    propertyIds[p.key] = id;

    const detail = await api.get(`/api/properties/${id}`);
    const annual = (detail.pricingRules || [])[0];
    const spanStart = `${year - 1}-01-01`;
    const spanEnd = `${year + 1}-12-31`;
    if (annual) {
      await api.put(`/api/properties/${id}/pricing/${annual.id}`, {
        label: 'Basse saison', pricePerNight: p.basePrice, pricingMode: 'fixed',
        dateRanges: [{ startDate: spanStart, endDate: spanEnd }], minNights: 1,
      });
    }
    let highId = null;
    for (const y of [year - 1, year, year + 1]) {
      const result = await api.post(`/api/properties/${id}/pricing/assign-dates`, {
        startDate: `${y}-07-01`, endDate: `${y}-08-31`, minNights: 2,
        target: highId ? { mode: 'existing', ruleId: highId }
          : { mode: 'new', label: 'Haute saison', pricePerNight: p.high, pricingMode: 'fixed', color: '#C99038' },
      });
      if (!highId) {
        const rules = (await api.get(`/api/properties/${id}`)).pricingRules || [];
        highId = (rules.find((r) => /haute/i.test(r.label)) || {}).id || null;
      }
      if (!result) break;
    }
    // setOptions REPLACES the set: the engine options go in with the demo's own.
    await api.put(`/api/properties/${id}/options`, { optionIds: [...Object.values(optionIds), linenId, breakfastId].filter(Boolean) }).catch((err) => report.warn(`options of ${p.name}: ${err.message}`));
  }

  // An hourly price needs its plugin: without it, the demo has no bath.
  const resource = plugins.includes('hourly-resources') ? await api.post('/api/resources', {
    name: plan.resource.name, propertyIds: Object.values(propertyIds), price: plan.resource.price,
    quantity: plan.resource.quantity, priceType: 'per_hour', isComplex: true, showsPlanningCard: true,
    slotDuration: 60, minimumUsageMinutes: 60, hourlyNextDayRate: plan.resource.price, openTime: '10:00', closeTime: '22:00',
    openDays: [0, 1, 2, 3, 4, 5, 6], turnoverMinutes: 15,
  }) : null;

  const clientIds = {};
  for (const c of plan.clients) {
    const created = await api.post('/api/clients', {
      firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone,
      address: c.address, city: c.city, postalCode: c.postalCode,
    });
    clientIds[c.key] = created.id;
  }

  const propertyByKey = Object.fromEntries(plan.properties.map((p) => [p.key, p]));
  let created = 0;
  const toCancel = [];
  const lastIds = [];
  for (const stay of plan.stays) {
    const property = propertyByKey[stay.propertyKey];
    const body = {
      propertyId: propertyIds[stay.propertyKey],
      clientId: clientIds[stay.clientKey],
      startDate: stay.startDate,
      endDate: stay.endDate,
      adults: stay.adults,
      children: stay.children,
      teens: 0,
      babies: 0,
      checkInTime: property.defaultCheckIn,
      checkOutTime: property.defaultCheckOut,
      platform: stay.platform,
      options: [
        ...stay.optionKeys.map((k) => ({ optionId: optionIds[k], quantity: 1 })),
        ...(stay.linen && linenId ? [{ optionId: linenId, quantity: 1 }] : []),
        ...(stay.breakfast && breakfastId ? [{ optionId: breakfastId, quantity: stay.adults + stay.children }] : []),
      ],
      doubleBeds: stay.linen ? Math.ceil(stay.adults / 2) : 0,
      singleBeds: stay.linen ? stay.children : 0,
      resources: resource && stay.bath ? [{
        resourceId: resource.id, quantity: stay.bath.hours, sessions: [{ date: stay.bath.date, start: stay.bath.start, end: stay.bath.end }],
      }] : [],
      forceMinNights: true,
      unlockPast: true,
    };
    let reservation;
    try {
      reservation = await api.post('/api/reservations', body);
    } catch (err) {
      report.skip(`stay ${stay.key} (${property.name} ${stay.startDate}→${stay.endDate}): ${err.message}`);
      continue;
    }
    created += 1;
    const id = reservation.id;
    lastIds.push(id);
    const payment = {};
    if (stay.depositPaid && (await api.get(`/api/reservations/${id}`)).depositAmount > 0) Object.assign(payment, { depositPaid: true, depositPaidDate: addDays(stay.startDate, -30) < plan.today ? addDays(stay.startDate, -30) : plan.today });
    if (stay.balancePaid) Object.assign(payment, { balancePaid: true, balancePaidDate: stay.startDate <= plan.today ? stay.startDate : plan.today });
    if (stay.endDate < plan.today) Object.assign(payment, { checkInDone: true, checkOutDone: true });
    if (Object.keys(payment).length) {
      await api.patch(`/api/reservations/${id}/payment`, { ...payment, unlockPast: true })
        .catch((err) => report.warn(`payment of ${stay.key}: ${err.message}`));
    }
    if (stay.cancelled) toCancel.push(id);
  }
  report.info(`${created}/${plan.stays.length} stays created`);

  // Cancelled last, and never the most recent booking: the reservation-number sequence only scans
  // live reservations, so cancelling the newest one would hand its number out again.
  const newest = Math.max(0, ...lastIds);
  for (const id of toCancel.filter((cancelId) => cancelId !== newest)) {
    await api.post(`/api/reservations/${id}/cancel?unlockPast=1`, { reason: 'Annulation du voyageur', unlockPast: true })
      .catch((err) => report.warn(`cancel of #${id}: ${err.message}`));
  }

  let devisCreated = 0;
  for (const d of plan.devis) {
    try {
      await api.post('/api/devis', {
        propertyId: propertyIds[d.propertyKey], clientId: clientIds[d.clientKey],
        startDate: d.startDate, endDate: d.endDate, adults: d.adults, children: d.children,
      });
      devisCreated += 1;
    } catch (err) {
      report.skip(`devis ${d.key}: ${err.message}`);
    }
  }
  report.info(`${devisCreated}/${plan.devis.length} devis created`);

  return { propertyIds, created };
}

async function attachPhotos(propertyIds, plan, report) {
  if (!PHOTOS_DIR) return;
  const files = fs.readdirSync(PHOTOS_DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  if (files.length === 0) return report.warn(`no image in ${PHOTOS_DIR}`);
  const propertiesModel = require('../src/domains/catalogue/models/propertiesModel');
  for (const [i, p] of plan.properties.entries()) {
    // An update that sends no field keeps the stored ones and stores the photo.
    await propertiesModel.update(propertyIds[p.key], {}, { buffer: fs.readFileSync(path.join(PHOTOS_DIR, files[i % files.length])) });
  }
  report.info(`${plan.properties.length} photos attached`);
}

async function main() {
  const today = args.today || localIsoToday();
  const plan = buildDemoDataset({ seed: SEED, today });
  const report = {
    skipped: [],
    info: (m) => console.log(`[seed-demo] ${m}`),
    warn: (m) => console.warn(`[seed-demo] warning: ${m}`),
    skip(m) { this.skipped.push(m); },
  };

  removeDemoDatabase();
  const plugins = prepareDemoDatabase();

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = startServer(port);
  let result;
  try {
    await waitForServer(base, child);
    const api = createApi(base);
    await api.post('/api/auth/login', { email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password });
    result = await seed(api, plan, plugins, report);
  } finally {
    await stopServer(child);
    if (process.env.SEED_DEMO_DEBUG) console.error(child.logs());
  }
  await attachPhotos(result.propertyIds, plan, report);

  for (const m of report.skipped) console.warn(`[seed-demo] skipped: ${m}`);
  if (tooFewStays(result.created, plan.stays.length)) {
    throw new Error(`only ${result.created} of ${plan.stays.length} planned stays could be created`);
  }
  console.log(`[seed-demo] done → ${DB_PATH} (seed ${plan.seed}, today ${plan.today})`);
}

main().catch((err) => {
  console.error('[seed-demo] failed:', err);
  process.exit(1);
});
