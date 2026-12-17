/**
 * Factures de séjour (specs/accounting/stay-invoices.md). Each payment received for a direct stay gets its Qonto invoice without a click, joined to the bank credit that
 * carries the money and sent to the guest. Nothing in the core behaves differently while it is absent.
 */

const { MIGRATIONS, TABLES } = require('./migrations');
const { create: createModel } = require('./stayInvoicesModel');
const { createStayInvoicing } = require('./invoicing');
const { createStayInvoiceMail, KIND: MAIL_KIND } = require('./invoiceMail');
const { buildRouter } = require('./routes');

const id = 'stay-invoices';
const HOURLY = 60 * 60 * 1000;
const hasTable = (db) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stay_invoices'").get());

function register(ctx) {
  ctx.migrations(MIGRATIONS);

  // Built on first use: where the plugin is not installed its table does not exist.
  let built = null;
  const api = () => {
    if (!built) {
      const model = createModel(ctx.db);
      let mailer = null;
      const invoicing = createStayInvoicing({
        db: ctx.db,
        model,
        mailAuto: () => ctx.mail.autoSends('stay_invoice'),
        sendMail: async (rowId) => ({ sent: (await mailer.send(rowId, {})).status === 200 }),
        logger: { log: ctx.log.info, warn: ctx.log.warn, error: ctx.log.error },
      });
      mailer = createStayInvoiceMail({ model, invoicing, sendTemplate: (mail) => ctx.mail.sendTemplate(mail) });
      built = { model, invoicing, mailer };
    }
    return built;
  };

  ctx.mount('/api/stay-invoices', (req, res, next) => buildRouter(api())(req, res, next));
  ctx.mail.onResend(MAIL_KIND, (args) => api().mailer.resend(args));

  // Rule 9 — at the payment, then every hour for a missed or failed issue, a transfer reconciled since and a mail still to send.
  // `reservation.updated` carries a payment undone: its invoice is cancelled even when the guest already has it (rule 10).
  const sync = ({ reservationId }) => (hasTable(ctx.db) ? api().invoicing.syncStay(reservationId) : null);
  ctx.events.on('reservation.paid', sync);
  ctx.events.on('reservation.updated', sync);
  ctx.jobs.every({
    name: 'stay-invoices-watch', intervalMs: HOURLY, bootDelayMs: 330 * 1000, run: async () => { await api().invoicing.watch(); },
  });

  // Rule 15 — the invoice under each paid row of the ledger; rule 12 — the one the confirmation e-mail carries; rule 11 — the credits of a payment link.
  ctx.ledgerInvoices((args) => (hasTable(ctx.db) ? api().invoicing.ledgerRows(args) : { rows: {} }));
  ctx.confirmationAttachments((args) => (hasTable(ctx.db) ? api().invoicing.confirmationAttachments(args) : []));
  ctx.saleInvoices((args) => (hasTable(ctx.db) ? api().invoicing.invoiceOfLink(args) : null));

  ctx.data({
    tables: TABLES,
    describe: (db) => {
      const count = hasTable(db) ? createModel(db).count() : 0;
      return count > 0 ? [{ label: `${count} ${count > 1 ? 'factures de séjour' : 'facture de séjour'} (les factures restent dans Qonto)`, count }] : [];
    },
    purge: () => { built = null; },
  });
}

module.exports = { id, register };
