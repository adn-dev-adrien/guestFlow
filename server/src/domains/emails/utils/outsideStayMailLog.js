/**
 * The e-mails of no stay in the history (specs/emails/outside-stay-email-log.md rules 1-5, 9-11): one place writes their `email_log` row and the line of the passage fiche, and one
 * place knows who sends each kind again.
 *
 *   record(entry, deps?)            → the row written, or null when an AUTOMATIC attempt (`automatic: true`) repeats the latest failure of the same message (rule 4)
 *                                     entry: { automatic?, kind, label, mailKey, ownerPluginId?, templateId?, saleId?, ficheUrl?, clientLabel?, placeLabel?, to, subject, text, status, errorMessage?, history? }
 *   registerCoreResend(kind, fn)    the core's own kind (`visit-payment-request`); a plugin declares its own with `ctx.mail.onResend`
 *   ownerOf(kind)                   → `{ pluginId, handler }` of a live owner, or null (rule 11)
 *   shape(row, { frDate })          → the `outsideStay` block of a history row, or null for a stay's row
 *   resend(row)                     → `{ sent: true, recipientEmail }`, or throws `{ code: 'NOT_OUTSIDE_STAY' | 'NO_OWNER' | 'REFUSED' | 'MAIL_FAILED' }`
 *
 * A handler is `async ({ mailKey, to, row }) => void`: it sends again, with the data as it stands, through its own path (so the voucher keeps its PDF and the link its current state), and
 * records the new row. It refuses with `Object.assign(new Error('<French sentence>'), { refused: true })`; any other error is a mail that did not leave.
 */

const NO_OWNER_REASON = 'Module désactivé — renvoi impossible';
const VISIT_KIND = 'visit-payment-request';

const core = new Map();

const models = () => ({
  log: require('../models/emailLogModel'),
  sales: require('../../payments/models/standaloneSalesModel'),
});

function historyLine(entry) {
  if (entry.history === false) return null;
  if (entry.status === 'sent') return typeof entry.history === 'object' && 'sent' in entry.history ? entry.history.sent : `${entry.label} envoyé à ${entry.to}`;
  return `${entry.label} : échec de l’envoi à ${entry.to}`;
}

function record(entry, deps = {}) {
  const log = deps.logModel || models().log;
  const sales = deps.sales || models().sales;
  const failed = entry.status === 'failed';
  if (failed && entry.automatic === true && entry.mailKey) { // rule 4 — only the automatic retries repeat themselves: an operator's click always writes its row and its line
    const latest = log.latestForMailKey(entry.mailKey);
    if (latest && latest.status === 'failed' && String(latest.errorMessage || '') === String(entry.errorMessage || '')) return null;
  }
  const saleId = entry.saleId == null ? null : Number(entry.saleId);
  const row = log.insert({
    templateId: entry.templateId == null ? null : entry.templateId,
    reservationId: null,
    status: entry.status,
    channel: 'smtp',
    errorMessage: failed ? String(entry.errorMessage || 'unknown') : '',
    renderedSubject: entry.subject,
    renderedBody: entry.text,
    recipientEmail: entry.to,
    saleRef: saleId == null ? null : sales.documentRef(saleId),
    kind: entry.kind,
    label: entry.label,
    mailKey: entry.mailKey,
    ownerPluginId: entry.ownerPluginId || null,
    clientLabel: entry.clientLabel || null,
    placeLabel: entry.placeLabel || null,
    ficheUrl: entry.ficheUrl || null,
  });
  const line = historyLine(entry);
  if (saleId != null && line) {
    try { sales.addHistory(saleId, line); } catch (error) { console.error('[outsideStayMailLog] fiche history line:', error && error.message); } // eslint-disable-line no-console
  }
  return row;
}

/** How many times one message (its `mailKey`) already left — the SEQUENCE of its calendar invitation (session-confirmation-warm-and-calendar rule 9). */
function sentCount(mailKey, deps = {}) {
  const log = deps.logModel || models().log;
  return mailKey ? Number(log.sentCountForMailKey(mailKey)) || 0 : 0;
}

function registerCoreResend(kind, handler) { core.set(kind, handler); }

function ownerOf(kind) {
  if (core.has(kind)) return { pluginId: null, handler: core.get(kind) };
  const registry = require('../../settings/ports/pluginHost').registry;
  const found = registry.all().find((plugin) => plugin.resendHandlers && plugin.resendHandlers.has(kind) && registry.isLive(plugin.id));
  return found ? { pluginId: found.id, handler: found.resendHandlers.get(kind) } : null;
}

/** The kind of a stored row: its own, or `visit-payment-request` for a link e-mail written before the column existed (it has a `saleRef` and no kind). */
const kindOfRow = (row) => row.kind || (row.saleRef ? VISIT_KIND : null);

const isOutsideStay = (row) => row.reservationId == null && Boolean(kindOfRow(row));

const frDate = (value) => {
  const day = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.split('-').reverse().join('/') : '';
};

/** `outsideStay` of a history row (rule 6): the label, the caption « client · where », the fiche link, and whether « Renvoyer » is on (rule 11). */
function shape(row, { templateName = '' } = {}) {
  if (!isOutsideStay(row)) return null;
  const kind = kindOfRow(row);
  const client = row.clientLabel || row.saleCustomerName || '';
  const place = row.placeLabel || (row.saleSoldAt ? `Passage du ${frDate(row.saleSoldAt)}` : '');
  const owner = ownerOf(kind);
  const sendable = Boolean(row.mailKey) || kind === VISIT_KIND;
  return {
    kind,
    label: row.label || templateName,
    caption: [client, place].filter(Boolean).join(' · '),
    ficheUrl: row.ficheUrl || null,
    resendable: Boolean(owner) && sendable,
    resendBlockedReason: owner ? (sendable ? null : 'Renvoi impossible : envoi trop ancien') : NO_OWNER_REASON,
  };
}

const failure = (code, message) => Object.assign(new Error(message), { code });

async function resend(row) {
  if (!row || !isOutsideStay(row)) throw failure('NOT_OUTSIDE_STAY', 'Cet email appartient à un séjour.');
  const owner = ownerOf(kindOfRow(row));
  if (!owner) throw failure('NO_OWNER', NO_OWNER_REASON);
  try {
    await owner.handler({ mailKey: row.mailKey || null, to: row.recipientEmail, row });
  } catch (error) {
    if (error && error.refused) throw failure('REFUSED', error.message);
    throw failure('MAIL_FAILED', 'L’e-mail n’a pas pu partir.');
  }
  return { sent: true, recipientEmail: row.recipientEmail };
}

const refused = (message) => Object.assign(new Error(message), { refused: true });

// The link e-mail of a visit is the core's own: it is sent again through the same function, to the same address, on the link of that mail (or, for a row written before the
// kind existed, the sale's open link).
registerCoreResend(VISIT_KIND, async ({ mailKey, to, row }) => {
  const saleId = Number(String(row.saleRef || '').replace('standalone:', ''));
  const stored = /^visit-link:(\d+)$/.exec(String(mailKey || ''));
  const open = stored ? null : require('../../payments/models/paymentLinksModel').findOpenForSale(row.saleRef);
  const linkId = stored ? Number(stored[1]) : (open && open.id);
  if (!linkId) throw refused('Le lien n’est plus ouvert.');
  const out = await require('../../payments/utils/standaloneSaleLinks').emailLink(saleId, linkId, { to });
  if (out.status === 200) return;
  if (out.status === 502) throw new Error(out.body.code || 'MAIL_FAILED');
  throw refused(out.body.code === 'LINK_NOT_OPEN' ? 'Le lien n’est plus ouvert.' : out.body.error);
});

module.exports = {
  record, sentCount, registerCoreResend, isCoreKind: (kind) => core.has(kind), ownerOf, shape, resend, kindOfRow, isOutsideStay, NO_OWNER_REASON, VISIT_KIND,
};
