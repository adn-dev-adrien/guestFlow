/**
 * What the accountant's downloads hold (specs/payments/cheque-planned-bank-date.md rule 23), read from the accounting plugin's export
 * stamp: `cheques` = `{ 'YYYY-MM': { at, list, held } }`, beside the older `exports` = `{ 'YYYY-MM': epoch ms }`.
 *
 *   months(db)                → every downloaded month `{ at (last day downloaded), list (dated cheques held), held }`
 *   monthHolding(db, day)     → the downloaded month a payment of that day falls inside (on or before its download day), or null
 *   heldMoney(db, key)        → `{ cents, month }` of what the files hold as anything but a dated cheque under `key`
 *   heldCheques(db)           → Map(current cheque ledger key → the day a file holds it on)
 *   chequesAfter(db, month, at, entries) → the `cheques` value once `entries` were downloaded
 *
 * A key is `<reservationId>|<deposit|balance|complement|endOfStayComplement|installment:N|note:ID>`, `sale:<saleId>` or
 * `resource-booking:<id>`.
 */

const standalonePayments = require('./standalonePaymentsModel');

const BUCKET_KINDS = new Set(['deposit', 'balance', 'complement', 'endOfStayComplement']);
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });

function stampOf(db) {
  try {
    const row = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'accounting-export' AND key = 'lastCsvExport'").get();
    return (row && JSON.parse(row.value)) || {};
  } catch {
    return {};
  }
}

function months(db) {
  const stamp = stampOf(db);
  const out = {};
  for (const [month, file] of Object.entries(stamp.cheques || {})) out[month] = { at: file.at, list: file.list || [], held: file.held || {} };
  // A month downloaded before the files were described is downloaded all the same.
  for (const [month, at] of Object.entries(stamp.exports || {})) {
    if (!out[month] && Number.isFinite(Number(at))) out[month] = { at: PARIS.format(new Date(Number(at))), list: [], held: {} };
  }
  if (stamp.month && stamp.at && !out[stamp.month]) out[stamp.month] = { at: String(stamp.at).slice(0, 10), list: [], held: {} };
  return out;
}

function monthHolding(db, day) {
  const text = String(day || '').slice(0, 10);
  const file = text && months(db)[text.slice(0, 7)];
  return file && text <= file.at ? text.slice(0, 7) : null;
}

function heldMoney(db, key) {
  let cents = 0;
  let month = null;
  for (const [name, file] of Object.entries(months(db)).sort()) {
    if (!(file.held[key] > 0)) continue;
    cents += file.held[key];
    month = name;
  }
  return { cents, month };
}

// Every dated cheque as it stands: its key, its place in the order of recording, what it belongs to and what it paid.
function currentCheques(db) {
  const out = [];
  try {
    for (const row of db.prepare(`SELECT s.id, s.reservationId, s.parts, t.amountCents FROM payment_settlements s
        JOIN payment_tenders t ON t.settlementId = s.id WHERE t.method = 'cheque' AND t.plannedBankDate IS NOT NULL`).all()) {
      let parts = [];
      try { parts = JSON.parse(row.parts) || []; } catch { /* unreadable: no part known */ }
      out.push({
        ledgerKey: `settlement-${row.id}-cheque`, kind: 'settlement', seq: row.id, source: `stay:${row.reservationId}`, amountCents: row.amountCents, buckets: parts.map((p) => p.kind),
      });
    }
  } catch { /* a schema without settlements */ }
  try {
    for (const row of standalonePayments.datedChequePayments()) {
      out.push({
        ledgerKey: `sale:standalone:${row.saleId}:cheque-${row.paymentId}`, kind: 'sale', seq: row.paymentId, source: `sale:${row.saleId}`, amountCents: row.amountCents, buckets: [],
      });
    }
  } catch { /* a schema without sales */ }
  return out;
}

/**
 * The record of each downloaded cheque under the cheque that stands for it now: itself, or — recorded anew after that download — one of
 * the same stay (same amount first, else the same buckets) or of the same sale. A cheque that already existed then never takes its place,
 * and a record is taken once. → `[{ record, key | null }]`
 */
function heirs(records, cheques) {
  const standing = new Set(cheques.map((c) => c.ledgerKey));
  const taken = new Set(records.filter((r) => standing.has(r.ledgerKey)).map((r) => r.ledgerKey));
  const out = records.map((record) => ({ record, key: standing.has(record.ledgerKey) ? record.ledgerKey : null }));
  const after = (c, record) => c.seq > Number((record.seen || {})[c.kind] || 0);
  const sameAmount = (c, record) => Number(c.amountCents) === Number(record.amountCents);
  const sameMoney = (c, record) => sameAmount(c, record) || c.kind === 'sale' || c.buckets.some((b) => (record.buckets || []).includes(b));
  for (const fits of [sameAmount, sameMoney]) {
    for (const entry of out.filter((o) => !o.key)) {
      const heir = cheques.filter((c) => !taken.has(c.ledgerKey) && c.source === entry.record.source && after(c, entry.record) && fits(c, entry.record))
        .sort((a, b) => a.seq - b.seq)[0];
      if (!heir) continue;
      entry.key = heir.ledgerKey;
      taken.add(heir.ledgerKey);
    }
  }
  return out;
}

function heldCheques(db) {
  const records = Object.values(months(db)).flatMap((file) => file.list);
  if (!records.length) return new Map();
  return new Map(heirs(records, currentCheques(db)).filter((o) => o.key).map((o) => [o.key, o.record.day]));
}

function heldKey(entry) {
  if (entry.cheque) return null;
  if (entry.direction === 'standalone') {
    const sale = /^standalone:(\d+):/.exec(String(entry.standaloneKey || ''));
    return sale ? `sale:${sale[1]}` : (entry.standaloneKey || null);
  }
  if (!entry.reservationId) return null;
  if (BUCKET_KINDS.has(entry.kind)) return `${entry.reservationId}|${entry.kind}`;
  if (entry.kind === 'installment' && entry.installment) return `${entry.reservationId}|installment:${entry.installment.number}`;
  if (entry.kind === 'midStayComplement') return `${entry.reservationId}|note:${entry.noteId}`;
  return null;
}

const lastSeq = (db, table) => {
  try { return Number((db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table) || {}).seq || 0); } catch { return 0; }
};

function chequesAfter(db, month, at, entries) {
  const all = stampOf(db).cheques || {};
  const cheques = currentCheques(db);
  // A record follows its heir for good, so that the next one recorded cannot take it too.
  const records = Object.values(all).flatMap((file) => file.list || []);
  for (const { record, key } of heirs(records, cheques)) if (key) record.ledgerKey = key;

  const seen = { settlement: lastSeq(db, 'payment_settlements'), sale: lastSeq(db, 'standalone_sale_payments') };
  const byKey = new Map(cheques.map((c) => [c.ledgerKey, c]));
  const file = all[month] || {};
  const list = new Map((file.list || []).map((record) => [record.ledgerKey, record]));
  const held = {};
  for (const entry of entries) {
    if (entry.cheque) {
      const { ledgerKey, amountCents } = entry.cheque;
      const cheque = byKey.get(ledgerKey) || {};
      if (!list.has(ledgerKey)) list.set(ledgerKey, { ledgerKey, source: cheque.source, buckets: cheque.buckets, amountCents, day: entry.paidDate, seen });
    } else {
      const key = heldKey(entry);
      if (key) held[key] = (held[key] || 0) + Math.round(Number(entry.encaissementTtc || 0) * 100);
    }
  }
  for (const [key, cents] of Object.entries(file.held || {})) held[key] = Math.max(held[key] || 0, cents);
  return { ...all, [month]: { at, list: [...list.values()], held } };
}

module.exports = {
  months, monthHolding, heldMoney, heldCheques, chequesAfter,
};
