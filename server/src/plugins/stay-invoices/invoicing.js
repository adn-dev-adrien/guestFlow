/**
 * The Qonto invoices of a direct stay (specs/accounting/stay-invoices.md): one invoice per payment received, in the guest's name, issued marked paid, joined to the bank
 * credit that carries the money and sent to the guest. The plugin never requires the issuer's plugin: it asks the core for the live issuer, and the stay's payments,
 * the provider's credits and the transfers reconciled to the stay through `core.payments`.
 *
 * A failure never touches the payment: it is recorded on the invoice (`pending`, retried by the hourly job, or `failed` with Qonto's own message) and nothing is lost.
 */

const sdk = require('../sdk');

const START = '2026-12-01';
const NOT_CONNECTED = 'Facturation Qonto non connectée.';
const PDF_PENDING_MESSAGE = 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.';
const RETRIED_CODES = new Set(['ISSUER_FAILED', 'ISSUER_UNAVAILABLE', 'ISSUER_REAUTH']);
// A 4xx validation answer carries Qonto's own message and would be refused again: shown, not retried.
const GIVEN_UP_CODES = new Set(['ISSUER_AMOUNT_MISMATCH', 'ISSUER_AMOUNT_UNREACHABLE', 'ISSUER_REFUSED']);
const KIND_LABELS = { deposit: 'Facture d’acompte', final: 'Facture de solde', full: 'Facture' };
const FIXED_RANKS = { deposit: 'Acompte', balance: 'Solde', complement: 'Complément', checkoutComplement: 'Complément', endOfStayComplement: 'Complément de fin de séjour' };
// A rank that only says the kind again (« Facture de solde · Solde ») is left out.
const REPEATS_KIND = { final: 'Solde', deposit: 'Acompte' };
const FIRST_MAIL_DELAY_MS = 10 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const refusal = (status, code, error) => ({ status, code, error });
const euroText = (cents) => `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const WATCH_DAYS = 60;
const MARK_GIVE_UP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const dm = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;
const parisDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(date);

function createStayInvoicing({
  db, model, issuers = () => sdk.coreModule('invoiceIssuers').current(), payments = () => sdk.core.payments, setQontoClientId = (...args) => sdk.core.clients.setQontoClientId(...args),
  refunds = (id) => sdk.coreModule('refundsModel').listByReservation(id), mailAuto = () => false, sendMail = async () => ({ sent: false }), now = () => new Date(), logger = console,
}) {
  const stayRow = (id) => db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id)) || null;
  const clientOf = (stay) => (stay.clientId ? db.prepare('SELECT * FROM read_clients WHERE id = ?').get(stay.clientId) : null) || {};
  const propertyName = (stay) => (db.prepare('SELECT name FROM read_properties WHERE id = ?').get(stay.propertyId) || {}).name || '';
  const { isDirectChannel } = sdk.coreModule('platformNameFormat');

  /** Rules 1, 4 — the stay is a direct one that still stands. */
  const invoiceable = (stay) => Boolean(stay) && stay.kind === 'reservation' && isDirectChannel(stay.platform);

  /** Every payment of the stay (rule 2), and those that get an invoice: recorded from the start date (rule 4). */
  // An acompte that already has its own invoice is never merged into a « full » payment afterwards (rule 2).
  const allPaymentsOf = (id) => {
    const deposit = model.activeOf(id, 'deposit');
    const apart = deposit && !JSON.parse(deposit.ledgerKeys || '[]').includes('balance');
    return payments().paidPaymentsOf(id, db, { keepApart: apart ? ['deposit'] : [] });
  };
  const invoicedFrom = (list) => list.filter((p) => p.paidDate && p.paidDate >= START);

  // Rule 6 — the VAT rate of the stay's period; 0 % when the period is not subject to VAT (Qonto's legal mention then applies).
  function rateOf(stay) {
    const regime = sdk.coreModule('vatRegimeModel').forRow(db, stay);
    return regime.regime === 'subject' ? Number(regime.rate) : 0;
  }

  /** Rule 8b — « Acompte », « Échéance 3/4 », « Solde et … » for the rows a payment covers; '' when it only repeats the kind. */
  function rankOf(payment, stayId) {
    const planSize = () => db.prepare('SELECT COUNT(*) AS n FROM read_reservation_installments WHERE reservationId = ?').get(Number(stayId)).n;
    const ranks = (payment.ledgerKeys || [payment.ledgerKey]).map((key) => {
      const plan = /^installment-(\d+)$/.exec(key);
      if (plan) return `Échéance ${plan[1]}/${planSize()}`;
      return FIXED_RANKS[key] || (key.startsWith('note-') ? 'Note de séjour' : '');
    }).filter(Boolean);
    const text = ranks.map((r, i) => (i === 0 ? r : r.charAt(0).toLowerCase() + r.slice(1))).join(' et ');
    return text === REPEATS_KIND[payment.kind] ? '' : text;
  }

  /** Rules 6-8 — the request of one payment's invoice: its lines by VAT rate, the title and the acomptes already received. */
  function requestOf(stay, payment, all, row) {
    const client = clientOf(stay);
    const property = propertyName(stay);
    const rate = rateOf(stay);
    const s = payment.split;
    const rank = rankOf(payment, stay.id);
    const heading = `${[KIND_LABELS[payment.kind], rank].filter(Boolean).join(' · ')} · Séjour ${stay.reservationNumber || stay.id} · ${property}`;
    // Rule 36 of specs/payments/cancellation-insurance.md — the insurance line of the options is cut in its two parts: the premium exempt, the margin at its own rate (0 % under a franchise).
    const insurance = payment.insurance || { premiumCents: 0, marginCents: 0, marginVatRate: 0 };
    const marginRate = sdk.coreModule('vatRegimeModel').forRow(db, stay).regime === 'subject' ? insurance.marginVatRate : 0;
    const parts = [
      [`Hébergement · ${property} · du ${dm(stay.startDate)} au ${dm(stay.endDate)}`, s.accommodationCents, rate],
      ['Options', s.optionsCents - insurance.premiumCents - insurance.marginCents, rate],
      ['Assurance annulation · prime', insurance.premiumCents, 0], ['Assurance annulation · frais de gestion', insurance.marginCents, marginRate],
      ['Prestations', s.resourcesCents, rate], ['Taxe de séjour', s.taxCents, 0],
    ].filter(([, cents]) => cents > 0);
    const gap = payment.amountCents - parts.reduce((sum, [, cents]) => sum + cents, 0);
    if (gap !== 0 && parts.length > 0) parts[0][1] += gap;
    const earlier = all.filter((p) => p.number < payment.number);
    const note = payment.kind === 'final' && earlier.length > 0
      ? `Total du séjour ${euroText(all.reduce((sum, p) => sum + p.amountCents, 0))} · acomptes reçus : ${earlier.map((p) => {
        const known = model.activeOf(stay.id, p.ledgerKey);
        return `${(known && known.number) || dm(p.paidDate)} (${euroText(p.amountCents)})`;
      }).join(', ')}` : null;
    return {
      idempotencyKey: `stay-invoice:${row.paymentKey}`,
      client: {
        firstName: client.firstName || '',
        lastName: client.lastName || '',
        street: [client.streetNumber, client.street].map((v) => String(v || '').trim()).filter(Boolean).join(' '),
        postcode: client.postalCode || '',
        city: client.city || '',
        countryCode: 'FR',
        clientId: client.qontoClientId || null,
      },
      header: heading,
      issueDate: parisDay(now()),
      performanceDate: stay.startDate,
      performanceEndDate: stay.endDate,
      items: parts.map(([title, cents, vatRate], i) => ({
        title,
        description: i === 0 && note ? `${heading}\n${note}` : heading,
        amountCents: cents,
        vatRate,
        vatGroup: `stay:${vatRate}`,
      })),
      discount: null,
      expectedTotalCents: payment.amountCents,
      paid: true,
    };
  }

  function failureOf(err) {
    const known = { ISSUER_REAUTH: 409, ISSUER_AMOUNT_MISMATCH: 502, ISSUER_AMOUNT_UNREACHABLE: 422, ISSUER_REFUSED: 422 }[err && err.code];
    if (known) return { status: known, code: err.code, error: err.message };
    logger.error('[stay-invoices] invoice failed:', err && err.message);
    return refusal(502, 'ISSUER_FAILED', 'Qonto n’a pas répondu : la facture sera retentée.');
  }

  const stateOf = (failure) => (GIVEN_UP_CODES.has(failure.code) ? 'failed' : (RETRIED_CODES.has(failure.code) ? 'pending' : null));

  const issuing = new Set();

  /** Rule 9 — issues the invoice of one payment now. Never throws; the outcome is recorded on the row. */
  async function issueRow(rowId, stayId = null) {
    const row = model.find(rowId);
    if (!row || row.state === 'issued' || row.state === 'cancelled') return row;
    if (issuing.has(row.id)) return row;
    issuing.add(row.id);
    try {
      const issuer = issuers();
      if (!issuer || !issuer.isReady()) return model.set(row.id, { state: 'pending', error: NOT_CONNECTED });
      const stay = stayRow(stayId || row.reservationId);
      const all = allPaymentsOf(row.reservationId);
      const payment = all.find((p) => p.ledgerKey === row.ledgerKey);
      if (!stay || !payment) return row;
      let issued;
      try {
        issued = await issuer.issue(requestOf(stay, payment, all, row));
      } catch (err) {
        const failure = failureOf(err);
        return model.set(row.id, { state: stateOf(failure), error: failure.error, attempts: row.attempts + 1 });
      }
      if (issued.clientId && stay.clientId && clientOf(stay).qontoClientId !== issued.clientId) setQontoClientId(db, stay.clientId, issued.clientId);
      // The row says what the document says: a later sync compares it to the payment and never cancels a correct invoice.
      const done = model.set(row.id, {
        state: 'issued', error: null, qontoInvoiceId: issued.invoiceId, number: issued.number, issuedAt: now().toISOString(), attempts: row.attempts + 1,
        amountCents: payment.amountCents, kind: payment.kind, markPending: issued.markPending ? 1 : 0,
      });
      await join(done, payment);
      return done;
    } finally {
      issuing.delete(row.id);
    }
  }

  const routeOf = (payment) => {
    if (payment.method === 'link' && payment.paymentLinkId != null) return 'link';
    if (payment.method === 'card') return 'batch';
    if (payment.method === 'link' || payment.method === 'transfer') return 'transfer';
    return 'none';
  };

  /** Rule 11 — joins the PDF to where the money arrived: the provider's credits, the transfer reconciled to the stay, the day's card batch; cash and cheque have nothing to join. */
  async function join(row, payment) {
    const route = routeOf(payment);
    try {
      if (route === 'link') await payments().attachToCredits({ invoiceId: row.qontoInvoiceId, paymentLinkId: payment.paymentLinkId });
      else if (route === 'transfer') await payments().attachToLedger({ invoiceId: row.qontoInvoiceId, reservationId: row.reservationId, ledgerKeys: payment.ledgerKeys });
      else if (route === 'batch') {
        const issuer = issuers();
        const found = issuer && issuer.isReady() ? await issuer.findCardBatch(payment.paidDate).catch(() => null) : null;
        if (found) await payments().attachInvoice({ invoiceId: row.qontoInvoiceId, transactionId: found.transactionId, part: 'batch' });
      }
    } catch (err) {
      logger.warn(`[stay-invoices] attachment of invoice ${row.number}:`, err && err.message);
    }
  }

  function attachmentOf(row, payment) {
    const route = routeOf(payment);
    if (route === 'none') return { state: null, creditLabel: null, parts: [] };
    const common = { invoiceId: row.qontoInvoiceId, paidOn: payment.paidDate };
    const found = route === 'transfer' ? payments().ledgerAttachmentView(common)
      : payments().attachmentView({ ...common, paymentLinkId: route === 'link' ? payment.paymentLinkId : null, route: route === 'link' ? 'link' : 'batch' });
    return found || { state: 'pending', creditLabel: route === 'transfer' ? '' : null, ...(route === 'transfer' ? { transfer: true } : {}), parts: [] };
  }

  /** Rule 10 — a payment undone: its invoice is cancelled in Qonto (when it exists) and recorded as cancelled. */
  async function cancelRow(row) {
    if (row.qontoInvoiceId) {
      const issuer = issuers();
      if (!issuer || !issuer.isReady() || typeof issuer.cancel !== 'function') return row;
      try {
        await issuer.cancel(row.qontoInvoiceId);
      } catch (err) {
        logger.warn(`[stay-invoices] cancelling invoice ${row.number}:`, err && err.message);
        return row;
      }
    }
    return model.set(row.id, { state: 'cancelled', cancelledAt: now().toISOString() });
  }

  const syncing = new Map();

  /** Rules 9-10 — brings the stay's invoices in step with its payments: cancels the undone ones, creates and issues the missing ones, sends the issued ones. One run at a time per stay. */
  function syncStay(reservationId) {
    const id = Number(reservationId);
    if (syncing.has(id)) return syncing.get(id);
    const run = (async () => {
      try {
        const stay = stayRow(id);
        if (!invoiceable(stay)) return;
        const all = allPaymentsOf(id);
        const due = invoicedFrom(all);
        // A payment still paid but kept out of the books (« caisse interne ») never cancels the invoice already issued on it (a pending or failed row has none to protect): only an undone payment does.
        const internal = new Set(payments().paidPaymentsOf(id, db, { includeInternal: true }).filter((p) => p.internalOnly).flatMap((p) => p.ledgerKeys));
        for (const row of model.activeFor(id)) {
          if (!due.some((p) => p.ledgerKey === row.ledgerKey) && !(row.state === 'issued' && internal.has(row.ledgerKey))) await cancelRow(row); // eslint-disable-line no-await-in-loop
        }
        for (const payment of due) {
          let known = model.activeOf(id, payment.ledgerKey);
          if (known && known.state === 'issued' && known.amountCents !== payment.amountCents) {
            // The payment was marked again with another amount: the old invoice no longer says what was paid.
            await cancelRow(known); // eslint-disable-line no-await-in-loop
            known = model.activeOf(id, payment.ledgerKey);
          }
          const row = known || model.insert({ reservationId: id, payment });
          if (row.state === 'pending') await issueRow(row.id); // eslint-disable-line no-await-in-loop
          else if (row.state === 'issued') await joinIfWaiting(row, payment); // eslint-disable-line no-await-in-loop
        }
        await mailIssued(id);
      } catch (err) {
        logger.error(`[stay-invoices] sync of stay ${id} failed:`, err && err.message);
      }
    })().finally(() => syncing.delete(id));
    syncing.set(id, run);
    return run;
  }

  /** Rule 11 — a transfer reconciled after the invoice exists: joined at the next pass. */
  async function joinIfWaiting(row, payment) {
    if (routeOf(payment) === 'none') return;
    const view = attachmentOf(row, payment);
    if (view.state === 'pending') await join(row, payment);
  }

  const emailOf = (stay) => String(clientOf(stay).email || '').trim();

  /** Rule 13 — the issued invoices not yet sent leave by their own mail, once, when the template sends by itself. The first payment's invoice waits for the confirmation (rule 12). */
  async function mailIssued(reservationId) {
    if (!mailAuto()) return;
    const stay = stayRow(reservationId);
    if (!stay || !EMAIL.test(emailOf(stay))) return;
    const all = allPaymentsOf(reservationId);
    for (const row of model.activeFor(reservationId)) {
      if (row.state !== 'issued' || row.mailedAt) continue;
      const first = all[0] && all[0].ledgerKey === row.ledgerKey;
      if (first && now().getTime() - Date.parse(row.issuedAt) < FIRST_MAIL_DELAY_MS) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        const done = await sendMail(row.id);
        if (done && done.sent) model.set(row.id, { mailedAt: now().toISOString() });
      } catch (err) {
        logger.warn(`[stay-invoices] mail of invoice ${row.number}:`, err && err.message);
      }
    }
  }

  /**
   * Rule 12 — the invoice of the payment that confirms the stay, for the confirmation e-mail: waits at most `timeoutMs` for it. `commit()` claims it once the confirmation really left,
   * so no second mail carries it; a confirmation that did not leave leaves the invoice to its own mail (rule 13).
   */
  async function confirmationAttachments({ reservationId, timeoutMs }) {
    let timer;
    await Promise.race([syncStay(reservationId), new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
    clearTimeout(timer);
    const stay = stayRow(reservationId);
    const none = { files: [], commit: () => {} };
    if (!invoiceable(stay) || !EMAIL.test(emailOf(stay))) return none;
    const first = allPaymentsOf(reservationId)[0];
    const row = first ? model.activeOf(reservationId, first.ledgerKey) : null;
    if (!row || row.state !== 'issued' || row.mailedAt) return none;
    const file = await pdfOf(row);
    if (!file.bytes) return none;
    return {
      files: [{ filename: `${String(row.number).replace(/[^\w.-]+/g, '-')}.pdf`, content: Buffer.from(file.bytes), contentType: 'application/pdf' }],
      commit: () => { if (!model.find(row.id).mailedAt) model.set(row.id, { mailedAt: now().toISOString() }); },
    };
  }

  async function pdfOf(row) {
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
    try {
      const pdf = await issuer.invoicePdf(row.qontoInvoiceId);
      return pdf ? { bytes: pdf.bytes, fileName: `${row.number || 'facture'}.pdf` } : refusal(409, 'ISSUER_PDF_PENDING', PDF_PENDING_MESSAGE);
    } catch (err) {
      return failureOf(err);
    }
  }

  async function appUrlOf(row) {
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
    try {
      return { url: await issuer.invoiceAppUrl(row.qontoInvoiceId) };
    } catch {
      return refusal(502, 'ISSUER_APP_URL', 'Qonto n’a pas pu être ouvert. Réessayez dans un instant.');
    }
  }

  /** Rule 15 — what the fiche says of a payment's invoice, from the server. `null` for a payment that gets none (before the start date, a platform stay). */
  function view(row, payment) {
    const issued = row && row.state === 'issued' && row.qontoInvoiceId;
    const refunded = issued && refunds(row.reservationId).length > 0;
    const kind = (issued && row.kind) || payment.kind;
    return {
      number: (row && row.number) || null,
      kind,
      kindLabel: KIND_LABELS[kind],
      state: row ? row.state : 'pending',
      error: (row && row.error) || null,
      attachment: issued ? attachmentOf(row, payment) : null,
      creditNoteDue: Boolean(refunded),
      mailable: Boolean(issued),
      canOpen: Boolean(row && row.qontoInvoiceId),
      path: `/stay-invoices/${payment.reservationId}/${payment.ledgerKey}`,
    };
  }

  /** `ctx.ledgerInvoices` — the invoice of each paid row of the stay's ledger. */
  function ledgerRows({ reservationId }) {
    // Rule 16 — the exports read every live invoice, a stay cancelled since included: its kept payments stay in the journal.
    const numbers = {};
    const days = {};
    model.activeFor(reservationId).filter((r) => r.state === 'issued' && r.number).forEach((r) => {
      const keys = (() => { try { return JSON.parse(r.ledgerKeys || 'null'); } catch { return null; } })();
      (Array.isArray(keys) && keys.length ? keys : [r.ledgerKey]).forEach((key) => {
        numbers[key] = r.number;
        if (r.issuedAt) days[key] = parisDay(new Date(r.issuedAt));
      });
    });
    const stay = stayRow(reservationId);
    if (!invoiceable(stay)) return { rows: {}, numbers, days };
    const rows = {};
    for (const payment of invoicedFrom(allPaymentsOf(reservationId))) {
      rows[payment.ledgerKey] = view(model.activeOf(reservationId, payment.ledgerKey), { ...payment, reservationId: Number(reservationId) });
    }
    return { rows, numbers, days };
  }

  /** « Réessayer » / « Créer la facture » (rule 15) — the failed or waiting invoice of a row is tried again now; `{ ok, invoice }` or a refusal. */
  async function issue(reservationId, ledgerKey) {
    const stay = stayRow(reservationId);
    if (!invoiceable(stay)) return refusal(400, 'NOT_INVOICEABLE', 'Séjour sans facture.');
    const all = allPaymentsOf(reservationId);
    const payment = invoicedFrom(all).find((p) => p.ledgerKey === ledgerKey);
    if (!payment) return refusal(404, 'NO_PAYMENT', 'Paiement introuvable.');
    const known = model.activeOf(reservationId, ledgerKey) || model.insert({ reservationId: Number(reservationId), payment });
    if (known.state === 'failed') model.set(known.id, { state: 'pending', error: null });
    const done = await issueRow(known.id);
    if (done.state !== 'issued') return refusal(done.state === 'failed' ? 422 : 409, done.state === 'failed' ? 'ISSUER_REFUSED' : 'ISSUER_UNAVAILABLE', done.error || 'Facture non créée.');
    return { ok: true, invoice: view(done, { ...payment, reservationId: Number(reservationId) }) };
  }

  /** « Réessayer » of the attachment: the PDF is joined again to where the money arrived. */
  async function attach(reservationId, ledgerKey) {
    const row = model.activeOf(reservationId, ledgerKey);
    const payment = allPaymentsOf(reservationId).find((p) => p.ledgerKey === ledgerKey);
    if (!row || row.state !== 'issued' || !payment) return refusal(400, 'NO_INVOICE', 'Pas de facture à joindre.');
    await join(row, payment);
    return { ok: true, attachment: attachmentOf(row, payment) };
  }

  /** Rule 9 — « marquer payée » that Qonto did not take at issue, tried again until it is paid there, then given up after a month. */
  async function retryMarks() {
    const issuer = issuers();
    if (!issuer || typeof issuer.markPaid !== 'function') return;
    for (const row of model.markPending()) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const status = await issuer.invoiceStatus(row.qontoInvoiceId);
        if (status === 'paid') { model.set(row.id, { markPending: 0 }); continue; }
        const payment = allPaymentsOf(row.reservationId).find((p) => p.ledgerKey === row.ledgerKey);
        // eslint-disable-next-line no-await-in-loop
        await issuer.markPaid({ invoiceId: row.qontoInvoiceId, paidAt: payment ? payment.paidDate : null });
        model.set(row.id, { markPending: 0 });
      } catch (err) {
        if (now().getTime() - Date.parse(row.issuedAt) > MARK_GIVE_UP_DAYS * DAY_MS) model.set(row.id, { markPending: 0 });
        logger.warn(`[stay-invoices] mark of invoice ${row.number}:`, err && err.message);
      }
    }
  }

  /** The hourly job (rule 9): the direct stays with a payment or an active invoice in the last 60 days — a payment whose event was missed, a failed issue, a payment undone, a transfer reconciled since, a mail still to send. */
  async function watch() {
    const since = new Date(now().getTime() - WATCH_DAYS * DAY_MS);
    const from = parisDay(since) > START ? parisDay(since) : START;
    const stays = db.prepare(`SELECT id FROM read_reservations WHERE kind = 'reservation' AND (depositPaidDate >= ? OR balancePaidDate >= ?
      OR complementPaidDate >= ? OR endOfStayComplementPaidDate >= ? OR (midStaySettledNotes IS NOT NULL AND substr(updatedAt, 1, 10) >= ?)
      OR id IN (SELECT reservationId FROM read_reservation_installments WHERE paid = 1 AND paidDate >= ?))`).all(from, from, from, from, from, from).map((r) => r.id);
    const open = new Set([...stays, ...model.openStays(since.toISOString())]);
    for (const id of open) await syncStay(id); // eslint-disable-line no-await-in-loop
    await retryMarks();
    return { checked: open.size };
  }

  /** `ctx.saleInvoices` — the invoice of the stay payment a payment link paid, so the provider joins its PDF to the credits. */
  function invoiceOfLink({ paymentLinkId }) {
    const row = model.linkInvoice(paymentLinkId);
    return row && row.qontoInvoiceId ? { invoiceId: row.qontoInvoiceId } : null;
  }

  return {
    syncStay, confirmationAttachments, ledgerRows, issue, attach, pdfOf, appUrlOf, watch, invoiceOfLink, view, requestOf, rankOf, allPaymentsOf, clientOf, stayRow, propertyName,
  };
}

module.exports = { createStayInvoicing, START, KIND_LABELS };
