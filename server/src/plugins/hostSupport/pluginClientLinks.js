/**
 * What the live plugins hold of a client, declared with `ctx.clientPurchases` and `ctx.clientMerge`
 * (specs/clients/client-purchases-and-merge.md rule 17). The core loops over the live plugins as `pluginFinanceActivity` does: a plugin that is
 * not live contributes nothing, and a purchases provider that throws costs its lines and a log line (the list then says it is incomplete).
 * A merge provider that throws is NOT caught: the merge runs in one transaction and the throw rolls it back (rule 14).
 *
 *   purchases({ clientId, email, emails, keys }) → { entries: [entry], incomplete }   `keys` = the keys of the lines already collected (the stays from the core, then the providers run first):
 *                                  a provider declared `{ afterOthers: true }` runs after the others and reads them, so it never reads another plugin's tables
 *   merge({ fromId, toId }) → { [label]: count }   what each live plugin moved, summed by label
 */
const registry = require('../sdk/registry');

const text = (value) => (typeof value === 'string' ? value : '');
const DAY = /^\d{4}-\d{2}-\d{2}/;

function entryOf(raw) {
  if (!raw || typeof raw !== 'object' || !text(raw.key) || !DAY.test(text(raw.date)) || !Number.isFinite(Number(raw.amountCents))) return null;
  return {
    key: raw.key,
    kind: text(raw.kind) || 'plugin',
    kindLabel: text(raw.kindLabel),
    title: text(raw.title),
    date: raw.date,
    dateLabel: text(raw.dateLabel),
    amountCents: Math.round(Number(raw.amountCents)),
    status: raw.status === 'cancelled' || raw.status === 'noShow' ? raw.status : null,
    href: text(raw.href) || null,
    parentRef: text(raw.parentRef) || null,
    parentIncludes: raw.parentIncludes === true,
    includedLabel: text(raw.includedLabel) || null,
    note: text(raw.note) || null,
  };
}

function purchases(args, logger = console) {
  const entries = [];
  let incomplete = false;
  const keys = [...(args.keys || [])];
  const records = registry.all().filter((record) => record.clientPurchases && registry.isLive(record.id));
  [...records.filter((record) => !record.clientPurchasesAfterOthers), ...records.filter((record) => record.clientPurchasesAfterOthers)].forEach((record) => {
    try {
      (record.clientPurchases({ ...args, keys: [...keys] }) || []).forEach((raw) => {
        const entry = entryOf(raw);
        if (entry) {
          entries.push({ ...entry, pluginId: record.id });
          keys.push(entry.key);
        }
        else logger.error(`[clientPurchases] ${record.id} returned a malformed entry, dropped`);
      });
    } catch (err) {
      incomplete = true;
      logger.error(`[clientPurchases] ${record.id} threw:`, err && err.message);
    }
  });
  return { entries, incomplete };
}

function merge(args) {
  const moved = {};
  registry.all().forEach((record) => {
    if (!record.clientMerge || !registry.isLive(record.id)) return;
    const answer = record.clientMerge(args) || {};
    Object.entries(answer.moved || {}).forEach(([label, count]) => {
      if (Number(count) > 0) moved[label] = (moved[label] || 0) + Number(count);
    });
  });
  return moved;
}

module.exports = { purchases, merge, entryOf };
