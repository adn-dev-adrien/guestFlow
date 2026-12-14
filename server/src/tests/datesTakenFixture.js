// Shared fixture of the held-dates suites (specs/payments/payment-link-lifecycle.md rules 10-12, 31-33, 37-39, 46, 48): the
// app's database in memory (the callers of rule 32 write through it), made-up stays and links, an iCal feed stub.
// Nothing leaves the process: no provider is connected, so a withdrawn link keeps its deactivation marker until a
// suite's fake provider reads it (`providerReads`).

process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const db = require('../database');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const { localIsoDate } = require('../shared/localDate');

const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIsoDate(d); };
const compact = (iso) => iso.replace(/-/g, '');
// « dd/mm », with « /yyyy » when the day is not in the reference year (the document's start): the label a ConflictList row shows for a
// day built from today, whatever today is (loop t17 N17-1 — J+40 crosses New Year from mid-November).
const dayLabel = (iso, referenceIso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === referenceIso.slice(0, 4) ? '' : `/${iso.slice(0, 4)}`}`;

let propertySeq = 100;
function freshProperty() {
  propertySeq += 1;
  db.prepare("INSERT INTO properties (id, name, defaultCheckIn, defaultCheckOut) VALUES (?, ?, '16:00', '10:00')").run(propertySeq, `Logement ${propertySeq}`);
  if (!db.prepare('SELECT 1 FROM clients WHERE id = 1').get()) {
    db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Lina', 'Exemple', 'lina@example.test')").run();
  }
  return propertySeq;
}

function addStay({ propertyId, kind = 'reservation', platform = 'direct', start, end, depositPaid = 0, balancePaid = 0, convertedReservationId = null, checkInTime = '16:00', checkOutTime = '10:00', extra = {} }) {
  const columns = {
    kind, propertyId, clientId: 1, startDate: start, endDate: end, adults: 2, platform, finalPrice: 400,
    depositAmount: 120, balanceAmount: 280, depositPaid, balancePaid, convertedReservationId, checkInTime, checkOutTime,
    ...(kind === 'devis' ? { devisNumber: `D-T-${Math.random().toString(36).slice(2, 8)}`, devisStatus: 'sent' } : {}),
    ...extra,
  };
  const names = Object.keys(columns);
  const info = db.prepare(`INSERT INTO reservations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => columns[n]));
  const id = Number(info.lastInsertRowid);
  if (kind === 'reservation') db.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?').run(`T${id}`, id);
  return id;
}

let linkSeq = 0;
function addLink(reservationId, { type = 'deposit', status = 'open', amountCents = 12000, providerLinkId } = {}) {
  linkSeq += 1;
  const row = paymentLinksModel.create({
    reservationId, type, amountCents, provider: 'qonto', providerLinkId: providerLinkId === undefined ? `pl_dt_${linkSeq}` : providerLinkId,
    url: `https://pay.example.test/dt/${linkSeq}`, status,
    expiresAt: new Date(Date.now() + 30 * 3600 * 1000).toISOString(),
  });
  return Number(row.id);
}

const linkOf = (id) => db.prepare('SELECT * FROM payment_links WHERE id = ?').get(id);

// Rules 18, 19, 64 — the provider deactivates a withdrawn link, then (`lastLook`) reads it once more an hour later.
// `provider` is a paymentLinkLifecycleFixture.fakeProvider.
async function providerReads(linkId, provider, { lastLook = true } = {}) {
  const { retryPendingCancellations, runLastLooks } = require('../domains/payments/utils/paymentPollRunner');
  const devisModel = require('../domains/devis/models/devisModel');
  await retryPendingCancellations({ paymentLinksModel, provider, database: db, only: linkId, devisModel });
  if (!lastLook) return;
  db.prepare('UPDATE payment_links SET lastLookAt = ? WHERE id = ? AND lastLookAt IS NOT NULL').run(new Date(Date.now() - 1000).toISOString(), linkId);
  await runLastLooks({ database: db, paymentLinksModel, provider, devisModel, now: new Date() });
}

function icsFeed(events) {
  const lines = ['BEGIN:VCALENDAR'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`, `SUMMARY:${e.summary || 'Reserved'}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

let sourceSeq = 500;
// A Booking source of the logement whose feed carries `events`; returns `sync()`.
function bookingFeed(propertyId) {
  sourceSeq += 1;
  const source = { id: sourceSeq, propertyId, url: `http://booking.example.test/${sourceSeq}`, platformKey: 'booking', platformLabel: 'Booking', name: 'Booking' };
  db.prepare('INSERT INTO ical_sources (id, propertyId, name, url, isActive, platformKey, platformLabel) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(source.id, propertyId, source.name, source.url, source.platformKey, source.platformLabel);
  let events = [];
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => icsFeed(events) });
  const model = require('../domains/calendar/models/propertyIcalModel').buildModel(db, { fetchImpl });
  return {
    source,
    sync: async (next) => { events = next; return model.syncSource(source); },
  };
}

module.exports = { db, inDays, dayLabel, freshProperty, addStay, addLink, linkOf, bookingFeed, providerReads };
