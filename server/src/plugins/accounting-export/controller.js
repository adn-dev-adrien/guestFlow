/**
 * Accounting controller — orchestrates the monthly sales CSV export and the platform-commission
 * preview. Thin: delegates to accountingModel (data), accountingExport (engine) and the core CSV
 * serializer. Accessible to both admins and the read-only accountant role.
 */

const sdk = require('../sdk');
const { csvJournal, salesJson } = require('./accountingExport');
const { drinksAccountRefusal } = require('./drinksGuard');
const { roundMoneyStrict, fromCentsStrict } = sdk.coreModule('money');
const { MOLLIE_DEFAULTS } = require('./settings');
const accountPlan = require('./accountPlan');

const { journalEntries } = sdk.coreModule('accountingOutput');

function parseMonthYear(query) {
  const month = Number(query.month);
  const year = Number(query.year);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(year) || year < 2000 || year > 9999) return null;
  return { month, year };
}

// Sales + refunds + cancellation compensations of the month (the core's `journalEntries`), and the entries a live plugin books
// in its own journal (the Mollie journal, specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-31), in one
// chronological stream: the CSV, the JSON preview and the synthesis can never drift apart.
const STAY_PAYMENT_KEYS = (entry) => ({
  deposit: ['deposit'], balance: ['balance'], installment: [`installment-${entry.installment && entry.installment.number}`],
  complement: ['complement', 'checkoutComplement'], endOfStayComplement: ['endOfStayComplement'], midStayComplement: [`note-${entry.noteId}`],
}[entry.kind] || []);

// stay-invoices rules 16-17 — a stay payment entry carries the number of its ledger row's live invoice (« Pièce »); none when the plugin is off or the row has none.
function withStayPieces(entries) {
  const numbers = new Map();
  return entries.map((entry) => {
    if (entry.piece || !(entry.reservationId > 0) || (entry.direction && entry.direction !== 'sale')) return entry;
    if (!numbers.has(entry.reservationId)) numbers.set(entry.reservationId, sdk.core.payments.ledgerInvoiceNumbers(entry.reservationId));
    const found = numbers.get(entry.reservationId);
    const key = STAY_PAYMENT_KEYS(entry).find((k) => found[k]);
    return key ? { ...entry, piece: found[key] } : entry;
  });
}

// specs/payments/cheque-planned-bank-date.md rule 21 — the money the journal leaves out: every dated cheque not cashed yet, whatever the month shown.
function pendingChequesOf(accountingModel) {
  const items = typeof accountingModel.bankDatabase === 'function'
    ? sdk.coreModule('pendingChequesModel').pending(accountingModel.bankDatabase()).map(({
      label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens,
    }) => ({
      label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens,
    }))
    : [];
  return items.length ? { pendingCheques: { count: items.length, totalCents: items.reduce((sum, item) => sum + item.amountCents, 0), items } } : {};
}

function monthEntries(accountingModel, params, plan = {}, mollie = null) {
  return [...withStayPieces(journalEntries(params, accountingModel)), ...(mollie || mollieEntries(accountingModel, params, plan)).entries]
    .sort((a, b) => String(a.paidDate || '').localeCompare(String(b.paidDate || '')));
}

// specs/plugins/meetch-cancellation-insurance.md rule 39 — the commission an insurance plugin earned, or gave back (negative cents).
const insuranceCommissionEntries = (found) => found.entries.filter((e) => e.kind === 'insuranceCommission' && e.amountCents !== 0).map((e) => ({
  reservationId: e.reservationId ?? null, kind: 'insuranceCommission', direction: 'insuranceCommission', paidDate: e.date,
  client: e.client || { firstName: '', lastName: '' }, encaissementTtc: fromCentsStrict(Math.abs(e.amountCents)),
  reversed: e.amountCents < 0, insuranceCommissionId: e.id, insuranceReference: e.reference || '',
}));

const MOLLIE_KINDS = new Set(['link', 'refund', 'credit', 'cost']);

/**
 * specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-31 — the Mollie facts of the month as journal entries
 * (their accounts are the plan's), and what the export page shows beside them: the clearing account's balance at month
 * end (rule 30) and the credits no payment explains yet, which book nothing (rule 31). The bank lines are left out when
 * the accountant books the bank himself (rule 29). The other entries live plugins book ride the same read.
 */
function mollieEntries(accountingModel, params, plan = {}) {
  const found = accountingModel.mollieByMonth ? accountingModel.mollieByMonth(params) : { entries: [], unattached: [], clearing: null };
  const accounts = { ...MOLLIE_DEFAULTS, ...plan };
  const withBank = String(accounts.mollieExportBank) !== '0';
  const labels = {
    [String(accounts.mollieClearingAccount)]: 'Compte d\'attente Mollie',
    [String(accounts.mollieBankAccount)]: 'Banque',
    // The fee account is a commission without VAT: the cabinet's label for the account when the plan names one (one source: accountPlan).
    [String(accounts.mollieFeeAccount)]: accountPlan.COMMISSION_ACCOUNT_LABELS[String(accounts.mollieFeeAccount)] || 'Frais Mollie',
  };
  // The journal code and the three accounts ride on the entry: the core's journal lines book a Mollie entry on them, outside the
  // sales journal's plan.
  const mollieAccounts = {
    journal: String(accounts.mollieJournalCode), clearing: String(accounts.mollieClearingAccount),
    bank: String(accounts.mollieBankAccount), fee: String(accounts.mollieFeeAccount),
  };
  const entries = found.entries.filter((e) => MOLLIE_KINDS.has(e.kind) && (withBank || e.kind !== 'credit')).map((e) => ({
    reservationId: e.reservationId == null ? null : e.reservationId, kind: 'mollie', direction: 'mollie', mollieKind: e.kind, paidDate: e.date,
    client: e.client || { firstName: '', lastName: '' }, amount: fromCentsStrict(e.amountCents), encaissementTtc: fromCentsStrict(e.amountCents),
    libelle: e.libelle || '', settlementReference: e.settlementReference || '', qontoReference: e.qontoReference || '', accountLabels: labels,
    // The ledger key and the sale of a paid link: read by the sales connector, never by a writer of the journal.
    ledgerKey: e.ledgerKey || null, saleKey: e.saleKey || null,
    mollieAccounts,
  }));
  return {
    entries: [...entries, ...insuranceCommissionEntries(found)],
    unattached: found.unattached.map((u) => ({ ...u, amount: fromCentsStrict(u.amountCents) })),
    clearing: found.clearing ? {
      account: String(accounts.mollieClearingAccount), asOf: found.clearing.asOf, balance: fromCentsStrict(found.clearing.balanceCents),
      clients: found.clearing.clients.map((c) => ({ ...c, balance: fromCentsStrict(c.balanceCents) })),
    } : null,
  };
}

// specs/payments/single-payment-at-check-in.md §3.3 rule 13 — the table folds the rows of one collection into ONE line whose amounts are the bank
// movement: the sums are made here, on every row of a group of two or more, and the page renders them.
function withGroupTotals(rows) {
  const members = new Map();
  for (const r of rows) {
    const id = r.paymentGroup && r.paymentGroup.id;
    if (id) members.set(id, [...(members.get(id) || []), r]);
  }
  const sum = (list, key) => roundMoneyStrict(list.reduce((t, r) => t + (Number(r[key]) || 0), 0));
  return rows.map((r) => {
    const list = r.paymentGroup && members.get(r.paymentGroup.id);
    if (!list || list.length < 2) return r;
    return {
      ...r,
      groupEncaissement: sum(list, 'encaissement'),
      groupNet: sum(list, 'net'),
      groupCommission: list.every((m) => m.commission == null) ? null : sum(list, 'commission'),
    };
  });
}

// `plan()` — the account plan of the export (specs/plugins/plugins-phase-p-productisation.md rule 27); none
// means the defaults.
// `onCsvExported(month, req, entries)` — specs/accounting/accounting-synthesis.md rules 16 and 40: the download is stamped once its file is built.
function createAccountingController(accountingModel, { plan = () => undefined, onCsvExported = () => {} } = {}) {
  return {
    salesCsv(req, res) {
      const params = parseMonthYear(req.query);
      if (!params) return res.status(400).json({ error: 'INVALID_MONTH_OR_YEAR' });
      const entries = monthEntries(accountingModel, params, plan());
      const refusal = drinksAccountRefusal(entries, plan());
      if (refusal) return res.status(refusal.status).json(refusal.body);
      const file = csvJournal.export(entries, { plan: plan(), period: params });
      onCsvExported(`${params.year}-${String(params.month).padStart(2, '0')}`, req, entries);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return res.send(file.body);
    },

    // JSON mirror of the CSV — same encaissements, same lines, but grouped per entry and pre-classified
    // (client / revenue / vat) so the UI can render the journal as cards. The strict guarantee: every row
    // in the CSV appears as exactly one `line` in the JSON.
    salesJson(req, res) {
      const params = parseMonthYear(req.query);
      if (!params) return res.status(400).json({ error: 'INVALID_MONTH_OR_YEAR' });
      // The Mollie facts are read once for the response: the stream and the clearing aid come from the same read.
      const mollie = mollieEntries(accountingModel, params, plan());
      const entries = monthEntries(accountingModel, params, plan(), mollie);
      const refusal = drinksAccountRefusal(entries, plan());
      if (refusal) return res.status(refusal.status).json(refusal.body);
      // Rules 30-31 — the aid to the accountant: what Mollie still holds, and the credits left unattached.
      return res.json({
        ...salesJson.export(entries, { plan: plan() }).body,
        ...pendingChequesOf(accountingModel),
        mollie: mollie.clearing ? { clearing: mollie.clearing, unattached: mollie.unattached } : null,
      });
    },

    // JSON preview of the platform commissions in the month — drives the AccountingPage table.
    platformsPreview(req, res) {
      const params = parseMonthYear(req.query);
      if (!params) return res.status(400).json({ error: 'INVALID_MONTH_OR_YEAR' });
      // The table reads the month's placed sale entries (the journal's own stream, each on its bank day), never the raw payment days: the cards above it and
      // this table list the same payments. Refunds, sales outside a stay and the other directions are no encaissement of a stay.
      const entries = journalEntries(params, accountingModel).filter((e) => !e.direction && e.reservationId > 0);
      // 2026-06-02: the table no longer pre-filters out direct bookings — Adrien wants every
      // encaissement of the month visible in one place. For direct bookings `gross` and
      // `commission` are `null` (rendered as `—`); `totalCommission` below still aggregates
      // only the rows where a commission is actually defined.
      const platformRows = entries
        .map((e) => ({
          // `reservationId` + `propertyName` added 2026-06-02 so the AccountingPage table can
          // link each row to its reservation file (admin only) and display the property.
          reservationId: e.reservationId,
          propertyName: e.propertyName || '',
          date: e.paidDate,
          kind: e.kind,
          client: `${e.client.firstName || ''} ${e.client.lastName || ''}`.trim() || `Réservation #${e.reservationId}`,
          platform: e.platform,
          gross: e.clientGrossAmount == null ? null : Number(e.clientGrossAmount),
          // Revenu brut (CA) = what the guest paid the platform = `encaissementTtc`. The NET (versement
          // banked by the owner) = `encaissementNetTtc` (= revenu brut − commission). Surfacing the net
          // so the operator can reconcile against the platform's bank transfer (2026-06-22).
          encaissement: Number(e.encaissementTtc),
          net: Number(e.encaissementNetTtc),
          // specs/platforms/platform-commission-line.md — the commission is the engine-computed line
          // (operator-entered `platformCommissionAmount`, or the legacy gross−net fallback inside
          // buildEntry). Read it off the entry instead of re-deriving from the gross here.
          commission: e.commission ? roundMoneyStrict(e.commission.ttc) : null,
          // specs/payments/single-payment-at-check-in.md §3.3 rule 13 — la collecte à laquelle cette écriture
          // appartient. Le tableau replie les écritures d'un même paiement en UNE ligne : sans ça il
          // affichait deux encaissements pour un seul mouvement bancaire, à rebours de la carte de
          // journal juste au-dessus qui, elle, les regroupe déjà (constaté en production 2026-09-01).
          paymentGroup: e.paymentGroup || null,
        }));
      const totalCommission = platformRows.reduce((s, r) => s + (r.commission || 0), 0);
      return res.json({ rows: withGroupTotals(platformRows), totalCommission: roundMoneyStrict(totalCommission) });
    },
  };
}

module.exports = {
  create: createAccountingController,
  monthEntries,
  __test: { withStayPieces, withGroupTotals, parseMonthYear, monthEntries, mollieEntries, taxOnlyEntries: salesJson.__test.taxOnlyEntries },
};
