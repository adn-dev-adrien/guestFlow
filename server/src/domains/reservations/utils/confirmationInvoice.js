/**
 * The invoice a stay's confirmation e-mail carries (specs/accounting/stay-invoices.md rule 12). The plugin that invoices stays declares `ctx.confirmationAttachments`;
 * the core asks the live ones, waits at most 30 s for the first invoice of the payment that confirms the stay, and sends the confirmation without it when nothing came.
 * A plugin answers `{ files, commit }`: it claims the invoice only when `commit()` is called, which the sender does once the confirmation really left; otherwise the invoice goes out by its own mail.
 * A plugin that fails costs a log line, never the confirmation.
 *
 *   confirmationAttachments(reservationId, { timeoutMs? }) → { files: [{ filename, content, contentType }], commit: () => void }
 */

const { registry } = require('../../settings/ports/pluginHost');

const WAIT_MS = 30 * 1000;

async function confirmationAttachments(reservationId, { timeoutMs = WAIT_MS } = {}) {
  const files = [];
  const commits = [];
  for (const record of registry.all()) {
    if (!record.confirmationAttachments || !registry.isLive(record.id)) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const got = await record.confirmationAttachments({ reservationId: Number(reservationId), timeoutMs });
      files.push(...(got && got.files) || []);
      if (got && typeof got.commit === 'function') commits.push(got.commit);
    } catch (err) {
      console.error(`[plugin:${record.id}] confirmation attachments failed: ${err.message}`); // eslint-disable-line no-console
    }
  }
  return { files, commit: () => commits.forEach((commit) => { try { commit(); } catch (err) { console.error(`[confirmation-invoice] commit failed: ${err.message}`); } }) }; // eslint-disable-line no-console
}

module.exports = { confirmationAttachments, WAIT_MS };
