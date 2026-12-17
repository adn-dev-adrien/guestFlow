/**
 * The invoice a stay's confirmation e-mail carries (specs/accounting/stay-invoices.md rule 12). The plugin that invoices stays declares `ctx.confirmationAttachments`;
 * the core asks the live ones, waits at most 30 s for the first invoice of the payment that confirms the stay, and sends the confirmation without it when nothing came.
 * A plugin that fails costs a log line, never the confirmation.
 */

const { registry } = require('../../settings/ports/pluginHost');

const WAIT_MS = 30 * 1000;

async function confirmationAttachments(reservationId, { timeoutMs = WAIT_MS } = {}) {
  const files = [];
  for (const record of registry.all()) {
    if (!record.confirmationAttachments || !registry.isLive(record.id)) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      files.push(...(await record.confirmationAttachments({ reservationId: Number(reservationId), timeoutMs })) || []);
    } catch (err) {
      console.error(`[plugin:${record.id}] confirmation attachments failed: ${err.message}`); // eslint-disable-line no-console
    }
  }
  return files;
}

module.exports = { confirmationAttachments, WAIT_MS };
