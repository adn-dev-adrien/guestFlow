/**
 * The journal entries live plugins book for the accounting export (specs/payments/mollie-rolling-reserve-and-incoming-payments.md
 * rules 28-31), declared with `ctx.journalEntries`. The export reads them here from every live plugin and never requires
 * the booking plugin. A provider answers `{ entries, unattached, clearing }` for the window `{ from, to }`.
 */

const { registry } = require('../../settings/ports/pluginHost');

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function list({ from, to }, logger = console, wanted = () => true) {
  const out = { entries: [], unattached: [], clearing: null };
  if (!DAY.test(String(from || '')) || !DAY.test(String(to || ''))) return out;
  registry.all().forEach((record) => {
    if (!record.journalEntries || !registry.isLive(record.id) || !wanted(record)) return;
    try {
      const found = record.journalEntries({ from, to }) || {};
      (found.entries || []).forEach((e) => out.entries.push({ ...e, pluginId: record.id }));
      (found.unattached || []).forEach((u) => out.unattached.push({ ...u, pluginId: record.id }));
      if (found.clearing) out.clearing = { ...found.clearing, pluginId: record.id };
    } catch (err) {
      logger.error(`[journalEntries] ${record.id} threw:`, err && err.message);
    }
  });
  return out;
}

/** The entries of one kind, asked only from the live providers that declare it; null when none does. */
function listKind(kind, window, logger = console) {
  const declares = (record) => Boolean(record.journalKinds && record.journalKinds.includes(kind));
  if (!registry.all().some((record) => record.journalEntries && declares(record) && registry.isLive(record.id))) return null;
  return list(window, logger, declares).entries.filter((e) => e.kind === kind);
}

module.exports = { list, listKind };
