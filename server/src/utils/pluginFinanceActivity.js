/**
 * The activity cards live plugins add to the Suivi financier, declared with `ctx.financeActivity`
 * (specs/accounting/finance-internal-cash-and-plugin-activity.md rules 8-13). The core loops over the live plugins exactly as
 * `pluginIncomingPayments.list` does: a plugin that is not live is skipped, one that throws contributes nothing and costs a log
 * line, a malformed card is dropped with its own line. The core never requires a plugin and stores nothing: switch the plugin off and its
 * cards, amounts and caisse leave the page.
 *
 *   list({ from, to, today }) → [card] sorted by `order` — see `normalise` for the shape the core keeps
 */

const registry = require('../plugins/sdk/registry');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/;
const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
const text = (value) => (typeof value === 'string' ? value : '');

function entryOf(raw) {
  if (!raw || typeof raw !== 'object' || !DAY.test(String(raw.date))) return null;
  return {
    date: raw.date,
    revenue: money(raw.revenue),
    revenueHt: money(raw.revenueHt),
    internalCash: money(raw.internalCash),
    collected: money(raw.collected),
    toCollect: money(raw.toCollect),
    ref: raw.ref == null ? null : String(raw.ref),
    label: text(raw.label),
    nature: text(raw.nature),
  };
}

const figure = (raw) => (raw && typeof raw === 'object' && Number.isFinite(Number(raw.value)) ? { ...raw, value: Number(raw.value) } : null);

function measureOf(raw) {
  const measure = raw && typeof raw === 'object' ? raw : {};
  return {
    units: figure(measure.units),
    volume: figure(measure.volume),
    occupancy: measure.occupancy && Number.isFinite(Number(measure.occupancy.rate)) ? { ...measure.occupancy } : null,
    pricePerUnit: measure.pricePerUnit && Number.isFinite(Number(measure.pricePerUnit.amount)) ? { ...measure.pricePerUnit } : null,
    notes: Array.isArray(measure.notes) ? measure.notes.filter((note) => typeof note === 'string' && note.trim()) : [],
  };
}

/** → the card the core keeps, or null when it has no key or no name. */
function normalise(raw) {
  if (!raw || typeof raw !== 'object' || !KEY.test(String(raw.key || '')) || !text(raw.name).trim()) return null;
  return {
    key: String(raw.key),
    name: raw.name,
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 100,
    entries: (Array.isArray(raw.entries) ? raw.entries : []).map(entryOf).filter(Boolean),
    measure: measureOf(raw.measure),
    caption: text(raw.caption),
  };
}

function list({ from, to, today }, logger = console) {
  const out = [];
  registry.all().forEach((record) => {
    if (!record.financeActivity || !registry.isLive(record.id)) return;
    let cards;
    try {
      cards = record.financeActivity({ from, to, today }) || [];
    } catch (err) {
      logger.error(`[financeActivity] ${record.id} threw:`, err && err.message);
      return;
    }
    (Array.isArray(cards) ? cards : []).forEach((raw) => {
      const card = normalise(raw);
      if (!card) {
        logger.error(`[financeActivity] ${record.id} returned a malformed card, dropped`);
        return;
      }
      out.push({ ...card, pluginId: record.id, id: `activity:${record.id}:${card.key}` });
    });
  });
  return out.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'fr'));
}

module.exports = { list, normalise };
