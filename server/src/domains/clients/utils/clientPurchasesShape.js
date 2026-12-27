/**
 * The « Achats » list of a client sheet, shaped (specs/clients/client-purchases-and-merge.md rules 1-8): pure, no database. The clients model reads the stays, the
 * sales and the plugins' lines, this puts them in one list — newest first, the purchases made inside a stay or a session nested under it, the euro of each counted once —
 * and says every label, so the page renders what it gets.
 *
 * An entry (`key`, `kind`, `kindLabel`, `title`, `date`, `dateLabel`, `amountCents`, `status` null | 'cancelled' | 'noShow', `href`, `parentRef`, `parentIncludes`, `note`) comes
 * from `stayEntry`, `saleEntry` or a plugin's `ctx.clientPurchases`. `parentRef` names the key of the entry it was bought inside; `parentIncludes` says its amount is already in
 * that parent's price (an order or a bath of a stay), so it is shown but not added again.
 */
const { toCents, frenchEuros } = require('../../../shared/money');
const { formatDateLong } = require('../../../shared/dateFr');
const { stayDatesLabel } = require('./clientWhenLabel');

const STATUS_LABELS = { cancelled: 'Annulé', noShow: 'Absent', upcoming: 'À venir' };
const day = (iso) => String(iso).slice(0, 10);
const nightsOf = (start, end) => Math.max(0, Math.round((Date.parse(`${day(end)}T00:00:00Z`) - Date.parse(`${day(start)}T00:00:00Z`)) / 86400000));

function stayEntry(row) {
  const nights = nightsOf(row.startDate, row.endDate);
  return {
    key: `reservation:${row.id}`,
    kind: 'stay',
    kindLabel: 'Séjour',
    title: row.propertyName || 'Séjour',
    date: day(row.startDate),
    dateLabel: `${stayDatesLabel(row)} · ${nights} nuit${nights > 1 ? 's' : ''}`,
    amountCents: toCents(row.finalPrice),
    status: row.kind === 'cancelled' ? 'cancelled' : null,
    href: `/reservations/${row.id}`,
    parentRef: null,
    parentIncludes: false,
    note: null,
  };
}

const timeLabel = (time) => {
  const [hours, minutes] = String(time || '').split(':').map(Number);
  if (!Number.isFinite(hours)) return '';
  return minutes ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${hours} h`;
};

/** A bath added on the stay's page (a `reservation_resources` line with hourly sessions): a sub-line of its stay, its price already in the stay's (rule 4). */
function stayBathEntry(row) {
  let sessions = [];
  try { sessions = JSON.parse(row.sessions || '[]'); } catch { sessions = []; }
  sessions = sessions.filter((session) => session && session.date).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.startTime).localeCompare(String(b.startTime)));
  if (sessions.length === 0) return null;
  return {
    key: `reservation-resource:${row.reservationId}:${row.lineId}`,
    kind: 'bath',
    kindLabel: 'Séance',
    title: row.resourceName || 'Séance',
    date: day(sessions[0].date),
    dateLabel: sessions.map((session) => [formatDateLong(day(session.date)), timeLabel(session.startTime)].filter(Boolean).join(' · ')).join(' ; '),
    amountCents: toCents(row.totalPrice),
    status: null,
    href: `/reservations/${row.reservationId}`,
    parentRef: `reservation:${row.reservationId}`,
    parentIncludes: true,
    note: null,
  };
}

const BOOKING_ORIGIN = /^resource-booking:(\d+)$/;

function saleEntry(row) {
  const booking = BOOKING_ORIGIN.exec(String(row.originRef || ''));
  const status = row.status === 'cancelled' ? 'cancelled' : (row.noShowAt ? 'noShow' : null);
  return {
    key: `sale:${row.id}`,
    kind: 'sale',
    kindLabel: 'Vente',
    title: `Vente n° ${row.id}`,
    date: day(row.soldAt),
    dateLabel: formatDateLong(day(row.soldAt)),
    amountCents: Number(row.totalCents) || 0,
    status,
    href: booking ? `/passages/${booking[1]}` : null,
    parentRef: null,
    parentIncludes: false,
    note: null,
    saleOf: row.originRef || null,
  };
}

/** A sale that is the money side of a booking already listed becomes that line's amount and status, not a line of its own (rule 2). */
function absorbSales(entries, sales) {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const kept = [];
  sales.forEach((sale) => {
    const booking = sale.saleOf ? byKey.get(sale.saleOf) : null;
    if (!booking) {
      kept.push(sale);
      return;
    }
    booking.amountCents = sale.amountCents;
    if (sale.status === 'cancelled' || (sale.status && !booking.status)) booking.status = sale.status;
  });
  return kept;
}

const INCLUDED_IN = { stay: 'dans le prix du séjour' };

function labelled(entry, today, parent = null) {
  const upcoming = !entry.status && entry.date > today;
  const status = entry.status || (upcoming ? 'upcoming' : null);
  const { saleOf, ...rest } = entry;
  return { ...rest, statusLabel: status ? STATUS_LABELS[status] : null, includedLabel: parent && entry.parentIncludes ? (entry.includedLabel || INCLUDED_IN[parent.kind] || 'dans le prix de la séance') : null };
}

/**
 * → { count, totalCents, summaryLabel, entries: [entry + { statusLabel, countedInTotal, children }] }
 * `today` is `YYYY-MM-DD`; a line is « À venir » while its date is after it.
 */
function shape({ stays = [], stayBaths = [], sales = [], plugin = [], today }) {
  const base = [...stays.map(stayEntry), ...stayBaths.map(stayBathEntry).filter(Boolean), ...plugin];
  const all = [...base, ...absorbSales(base, sales.map(saleEntry))];
  const byKey = new Map(all.map((entry) => [entry.key, entry]));
  const children = new Map();
  const top = [];
  // The list has two levels: a line bought inside a line that is itself inside a stay hangs from the stay (the root of the chain), the label saying what it was bought in.
  const rootOf = (entry) => {
    let current = entry;
    for (let hops = 0; current.parentRef && byKey.has(current.parentRef) && hops < 5; hops += 1) current = byKey.get(current.parentRef);
    return current;
  };
  all.forEach((entry) => {
    const parent = entry.parentRef ? byKey.get(entry.parentRef) : null;
    // An entry that names a parent missing from the list (a devis, a superseded stay, a plugin off) is dropped, never promoted to a counted top-level line.
    if (entry.parentRef && !parent) return;
    if (parent) {
      const root = rootOf(parent);
      children.set(root.key, [...(children.get(root.key) || []), { ...labelled(entry, today, parent), countedInTotal: !entry.parentIncludes && entry.status !== 'cancelled' }]);
    } else {
      top.push({ ...labelled(entry, today), countedInTotal: !entry.parentIncludes && entry.status !== 'cancelled' });
    }
  });
  top.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.key < b.key ? -1 : 1));
  const entries = top.map((entry) => ({ ...entry, children: (children.get(entry.key) || []).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) }));
  const counted = entries.flatMap((entry) => [entry, ...entry.children]).filter((entry) => entry.countedInTotal);
  const totalCents = counted.reduce((sum, entry) => sum + entry.amountCents, 0);
  const count = entries.filter((entry) => entry.status !== 'cancelled').length;
  return {
    count,
    totalCents,
    summaryLabel: `${count} achat${count > 1 ? 's' : ''} · ${frenchEuros(totalCents / 100)}`,
    entries,
  };
}

module.exports = { shape, stayEntry, saleEntry, STATUS_LABELS };
