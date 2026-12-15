/**
 * Export comptable (specs/accounting/accountant-accounting-export.md; module per specs/plugins/plugins-phase-2-hosts.md
 * §3.E). The monthly sales journal and its CSV, the platform account plan, and the accountant's way
 * in. Nothing is stored as accounting: the journal is recomputed from core money data at every read.
 *
 * The cancellation compensations stay core (rule 21): their CRUD keeps its routes in
 * routes/accounting.js; the journal only reads them. The platform columns `commissionAccountNumber`
 * and `hasVatOnCommission` stay declared by the core (rule 20); only this plugin reads and writes them.
 */

const { create: createAccountingModel } = require('./accountingModel');
const { create: createAccountingController } = require('./controller');
const { create: createPlatformAccountsModel } = require('./platformAccountsModel');
const { create: createPlatformAccountsController } = require('./platformAccountsController');
const { create: createSynthesisModel } = require('./synthesisModel');
const { create: createSynthesisController } = require('./synthesisController');
const sdk = require('../sdk');
const { csvJournal } = require('./accountingExport');
const accountPlan = require('./accountPlan');
const { monthEntries } = require('./controller');
const { drinksAccountRefusal } = require('./drinksGuard');
const { copySettingsFromAppSettings } = require('./migrations');
const {
  PLUGIN_ID, DEFAULTS, declaredSettings, createAccountSettings, readTtcSplitFrom, storeTtcSplitFrom, storeLastCsvExport,
  storeStayClosingFrom,
} = require('./settings');

const id = PLUGIN_ID;

// Rules 40 and 48 — the browser's own word on where a request comes from (Fetch Metadata), or the header the app's
// own download sends (a page of another site cannot add a custom header to a navigation, and a cross-origin fetch
// carrying one is refused at its CORS preflight). Plain HTTP and older Safari send no Fetch Metadata: the header
// stamps there too.
const DOWNLOAD_HEADER = 'x-guestflow-download';
const isSameOriginRequest = (req) => {
  const headers = (req && req.headers) || {};
  if (headers['sec-fetch-site'] === 'same-origin') return true;
  const crossSite = headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin';
  return !crossSite && headers[DOWNLOAD_HEADER] === '1';
};
const vatRegimeModel = sdk.coreModule('vatRegimeModel');
const { journalEntries } = sdk.coreModule('accountingOutput');

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const tableColumns = (db, name) => new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));

// Rule 22 — the platform rows that carry a commission account or a « TVA déductible » box.
function configuredPlatformCount(db) {
  if (!hasTable(db, 'platforms')) return 0;
  // A regime other than the default (`no_vat`) is configuration too (specs/platforms/platform-host-statement-and-commission-vat.md rule 13).
  const regime = tableColumns(db, 'platforms').has('commissionVatRegime') ? " OR commissionVatRegime != 'no_vat'" : '';
  return db.prepare(`
    SELECT COUNT(*) AS n FROM platforms
    WHERE LOWER(name) != 'direct'
      AND ((commissionAccountNumber IS NOT NULL AND commissionAccountNumber != '') OR hasVatOnCommission = 1${regime})
  `).get().n;
}

function register(ctx) {
  ctx.settings.declare(declaredSettings(ctx.db));
  ctx.migrations([
    { name: 'settings_from_app_settings_v1', up: copySettingsFromAppSettings },
    // Rule 35 — the TTC-share split starts the month after this version is installed.
    { name: 'ttc_split_from_v1', up: (db) => { if (hasTable(db, 'plugin_settings')) storeTtcSplitFrom(db); } },
    // specs/payments/mixed-method-payments.md rule 58 — a one-method stay's closing refund starts the month after too.
    { name: 'stay_closing_from_v1', up: (db) => { if (hasTable(db, 'plugin_settings')) storeStayClosingFrom(db); } },
  ]);

  // Built on first use: the plugins register while the core is still booting.
  let controller = null;
  let platformAccounts = null;
  let synthesisModel = null;
  let synthesis = null;
  const plan = () => ({ ...createAccountSettings(ctx.db).read(), ttcSplitFrom: readTtcSplitFrom(ctx.db) });
  const getController = () => {
    if (!controller) controller = createAccountingController(createAccountingModel(ctx.db), {
      plan,
      // Rule 40 — only a download the app's own page asked for stamps: a GET reached from elsewhere (a link
      // opened from another site, a preview, a probe) writes nothing.
      onCsvExported: (month, req) => { if (isSameOriginRequest(req)) storeLastCsvExport(ctx.db, month); },
    });
    return controller;
  };
  // specs/accounting/accounting-synthesis.md — the « Synthèse » tab of the Comptabilité page.
  const getSynthesis = () => {
    if (!synthesis) {
      synthesis = createSynthesisController(() => {
        if (!synthesisModel) synthesisModel = createSynthesisModel(ctx.db);
        return synthesisModel;
      }, { plan });
    }
    return synthesis;
  };
  const getPlatformAccounts = () => {
    if (!platformAccounts) {
      platformAccounts = createPlatformAccountsController(createPlatformAccountsModel(ctx.db), {
        regimeInForce: () => vatRegimeModel.inForceBlock(ctx.db) || { regime: 'subject' },
      });
    }
    return platformAccounts;
  };

  // specs/accounting/accounting-receipts-connector.md rule 20 (SDK 2.75.0) — the journal of a month as neutral role lines, read-only: the bank receipts export
  // explains a credit with what the journal booked for the same payment, never with a figure of its own.
  let journalModel = null;
  ctx.accountingJournal({
    roleLinesOfMonth: ({ year, month }) => {
      if (!journalModel) journalModel = createAccountingModel(ctx.db);
      const splitFrom = plan().ttcSplitFrom;
      return journalEntries({ year, month }, journalModel).map((entry) => ({
        reservationId: entry.reservationId == null ? null : Number(entry.reservationId),
        kind: entry.kind,
        direction: entry.direction,
        installmentNumber: entry.installment ? Number(entry.installment.number) : null,
        standaloneKey: entry.standaloneKey || null,
        paidDate: entry.paidDate,
        lines: csvJournal.entryLines(entry, splitFrom ? { splitFrom } : undefined),
      }));
    },
    // specs/accounting/accounting-sales-connector.md rules 3, 7-8 — the month's sales journal for the Qonto tool's FEC: the very stream the CSV writes
    // (`monthEntries`, the Mollie journal included), each entry rendered by the CSV's own `entryToRows` with the operator's plan. Cells are
    // latin-1 as the CSV writes them. The drinks guard refuses here exactly as the CSV route does.
    salesOfMonth: ({ year, month }) => {
      if (!journalModel) journalModel = createAccountingModel(ctx.db);
      const accounts = plan();
      const entries = monthEntries(journalModel, { year, month }, accounts);
      const refusal = drinksAccountRefusal(entries, accounts);
      if (refusal) return { refusal: { status: refusal.status, body: refusal.body }, entries: [] };
      const latin1 = (value) => csvJournal.toLatin1Text(value);
      return {
        refusal: null,
        entries: entries.map((entry) => {
          const roles = csvJournal.entryVentilation(entry, accounts).map((line) => line.role);
          const client = entry.client || {};
          return {
            identity: {
              reservationId: entry.reservationId == null ? null : Number(entry.reservationId),
              kind: entry.kind || null,
              direction: entry.direction || null,
              installmentNumber: entry.installment ? Number(entry.installment.number) : null,
              refundId: entry.refundId == null ? null : Number(entry.refundId),
              compensationId: entry.compensationId == null ? null : Number(entry.compensationId),
              standaloneKey: entry.standaloneKey || null,
              standaloneRole: entry.standaloneRole || null,
              piece: entry.direction === 'standalone' ? latin1(entry.piece || '') : '',
              mollieKind: entry.mollieKind || null,
              settlementReference: entry.settlementReference || '',
              qontoReference: entry.qontoReference || '',
              mollieLedgerKey: entry.ledgerKey || null,
              mollieSaleKey: entry.saleKey || null,
              paidDate: entry.paidDate || null,
              clientAccount: accountPlan.buildClientAccount(client.lastName),
              clientLabel: latin1([String(client.lastName || '').trim().toUpperCase(), String(client.firstName || '').trim()].filter(Boolean).join(' ')),
            },
            rows: csvJournal.entryToRows(entry, accounts).map((row, index) => ({
              role: roles[index],
              cells: row.map((cell) => (typeof cell === 'string' ? latin1(cell) : cell)),
            })),
          };
        }),
      };
    },
  });

  ctx.route('get', '/api/accounting/sales.csv', (req, res) => getController().salesCsv(req, res));
  ctx.route('get', '/api/accounting/sales', (req, res) => getController().salesJson(req, res));
  ctx.route('get', '/api/accounting/platforms', (req, res) => getController().platformsPreview(req, res));
  ctx.route('get', '/api/accounting/synthesis', (req, res) => getSynthesis().synthesis(req, res));
  // accounting-platform-commission-and-no-deposit.md §3.7 + §4.3 — the Plan comptable page. The
  // refresh re-runs the platform rescan so a brand-new platform name surfaces without a restart.
  ctx.route('get', '/api/accounting/platform-accounts', (req, res) => getPlatformAccounts().getAll(req, res));
  ctx.route('put', '/api/accounting/platform-accounts', (req, res) => getPlatformAccounts().saveAll(req, res));
  ctx.route('post', '/api/accounting/platform-accounts/refresh', (req, res) => getPlatformAccounts().refresh(req, res));

  // Rule 3 — the accountant reads the journal and edits the account plan, nothing else here. The
  // read of the compensations is core (middleware/enforceRoleAccess).
  ctx.roleAccess('accountant', [
    { method: 'GET', re: /^\/accounting\/sales(\.csv)?$/ },
    { method: 'GET', re: /^\/accounting\/platforms$/ },
    { method: 'GET', re: /^\/accounting\/synthesis$/ },
    { method: 'GET', re: /^\/accounting\/platform-accounts$/ },
    { method: 'PUT', re: /^\/accounting\/platform-accounts$/ },
    { method: 'POST', re: /^\/accounting\/platform-accounts\/refresh$/ },
  ]);

  // Rule 22 — only configuration is erased; every payment, refund, compensation and stay is core
  // data the journal reads, so a reinstall shows the same journal for the same months.
  ctx.data({
    tables: [],
    describe: (db) => {
      const lines = [];
      const platforms = configuredPlatformCount(db);
      if (platforms > 0) {
        lines.push({ label: platforms > 1 ? `les comptes de ${platforms} plateformes` : 'les comptes d’une plateforme', count: platforms });
      }
      // Settings still at their defaults have nothing to erase, so they are not listed.
      const customised = createAccountSettings(db).customisedCount();
      if (customised > 0) lines.push({ label: 'les comptes et taux par défaut', count: customised });
      return lines;
    },
    // The plugin settings themselves are deleted by the Plugins controller. The old app_settings
    // columns go back to their defaults too: the copy migration is forgotten with the erasure and
    // reruns at the next install, so it must not find the erased values there.
    purge: (db) => {
      sdk.core.platforms.clearCommissionAccounting(db);
      sdk.core.settings.resetLegacyColumns(db, DEFAULTS);
    },
  });
}

module.exports = { id, register };
