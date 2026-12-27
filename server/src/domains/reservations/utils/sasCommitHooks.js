/**
 * The arrival SAS commit contract of plugin steps (specs/plugins/plugins-phase-3c-hourly-resources.md rules
 * 6–8). A plugin declares a hook with `ctx.sasCommit({ step, validate, complementItems, write })`;
 * the SAS controller runs them around the core commit, only while the plugin is live.
 *
 *   validate(reservation, payload)        → { ok: true } | { ok: false, status, body }   (step ran)
 *   complementItems(reservation, payload) → [{ key, label, amount, component? }]         (every commit)
 *   write(db, reservation, payload)       → void, inside the commit's transaction         (step ran)
 *   after(reservation)                    → { status, body } | void, once the commit is written (optional, SDK 2.44.0): what a plugin re-derives from what its `write` stored; a refusal is answered, never swallowed
 *   validateDeparture(reservation)        → { ok: false, status, body } | void (optional): refuses the departure SAS commit (see `departureRefusal`)
 *   soldOptions(reservation, payload)     → [{ optionId, units }] | undefined (optional, SDK 2.44.0): the catalogue articles the step sells AT ARRIVAL, as an ordinary SAS sale (the
 *                                          recap line, the arrival complement, the « Payé maintenant / En fin de séjour » choice, the article's VAT). An array (even empty)
 *                                          says what the SAS sells of those articles; `undefined` says nothing. Pure, like `complementItems`.
 *
 * `payload` is `pluginSteps[step]` of the commit body; `undefined` when the step did not run.
 *
 * Since SDK 2.0.0 the arrival PREVIEW calls `prepare` too, on every gesture of the recap
 * (specs/sas/sas-arrival-total-server-side.md rules 10-12): `validate` and `complementItems` must be pure —
 * read, never write, same answer for the same reservation and payload. The preview discards `writes`.
 */

const { registry } = require('../../settings/ports/pluginHost');
const { roundMoneyStrict } = require('../../../shared/money');
const { notDepartureCharge } = require('./departureChargeLines');
const sasCommitHooksModel = require('../models/sasCommitHooksModel');

function liveHooks() {
  return registry.all()
    .filter((record) => record.sasCommits.length > 0 && registry.isLive(record.id))
    .flatMap((record) => record.sasCommits.map((hook) => ({ pluginId: record.id, hook })));
}

const hasColumn = (db, table, column) => {
  try { return sasCommitHooksModel.pragmaTableInfo(db, table).some((c) => c.name === column); } catch { return false; }
};

// The lines plugins billed on this stay before. Their labels let the commit drop a copy an older
// dialog carries back (rule 7); those of a plugin that is not live are kept as stored (rule 8).
function storedPluginLines(db, reservationId) {
  if (!hasColumn(db, 'reservation_custom_options', 'sasLineKey')) return [];
  return sasCommitHooksModel.listReservationCustomOptionsByReservationIdAndSasLineKey(db, notDepartureCharge(db), Number(reservationId));
}

/**
 * Everything the plugins add to an arrival commit. Returns `{ refusal }` on the first refusal, or
 * `{ items, writes, labels, soldOptions }`: the complement items they bill (tagged `sasLineKey`), the writes to run
 * inside the transaction, and every label a plugin line goes by on this stay.
 */
function prepare({ reservation, pluginSteps = {}, db = require('../../../database') }) {
  const items = [];
  const writes = [];
  let soldOptions;
  const hooks = liveHooks();
  const live = new Set(hooks.map((h) => h.pluginId));
  const stored = storedPluginLines(db, reservation.id);
  // Rule 8 (P10) — what a plugin billed stays, at its amount, while that plugin is off: the commit
  // rewrites every SAS line, so it is re-sent as stored.
  for (const row of stored) {
    if (live.has(String(row.sasLineKey).split(':')[0])) continue;
    items.push({ label: String(row.description).trim(), amount: Number(row.amount), offered: Number(row.offered) === 1, sasLineKey: row.sasLineKey });
  }
  for (const { pluginId, hook } of hooks) {
    const payload = pluginSteps && Object.prototype.hasOwnProperty.call(pluginSteps, hook.step)
      ? pluginSteps[hook.step]
      : undefined;
    if (payload !== undefined) {
      const verdict = hook.validate(reservation, payload) || { ok: true };
      if (!verdict.ok) return { refusal: { status: verdict.status || 409, body: verdict.body || {} } };
      writes.push((db) => hook.write(db, reservation, payload));
    }
    if (typeof hook.soldOptions === 'function') {
      const sold = hook.soldOptions(reservation, payload);
      if (Array.isArray(sold)) soldOptions = [...(soldOptions || []), ...sold];
    }
    for (const item of hook.complementItems(reservation, payload) || []) {
      const amount = roundMoneyStrict(item.amount);
      // specs/pricing/pricing-components.md rule 90.3 — a component of a line (`component: { kind, resourceId }`) rides along, 0 € included:
      // the commit puts it on the line it belongs to, and a component that drops to 0 shrinks back.
      const component = item.component && item.component.kind ? { kind: String(item.component.kind), resourceId: Number(item.component.resourceId) } : null;
      if (!(amount > 0) && !(component && amount === 0)) continue;
      items.push({ label: String(item.label || '').trim(), amount, sasLineKey: `${pluginId}:${item.key}`, ...(component ? { component } : {}) });
    }
  }
  const labels = new Set([...stored.map((row) => String(row.description).trim()), ...items.map((i) => i.label)]);
  return { items, writes, labels, soldOptions };
}

/** Optional `after(reservation)` of every live hook, run once the arrival commit is written (specs/resources/per-person-equipment.md rule 19): the first refusal one answers, or null. */
function after(reservation) {
  for (const { hook } of liveHooks()) {
    const refusal = typeof hook.after === 'function' ? hook.after(reservation) : null;
    if (refusal && refusal.status && refusal.status !== 200) return refusal;
  }
  return null;
}

/**
 * Optional `validateDeparture(reservation)` of every live hook: `{ ok: false, status, body }` stops the departure SAS commit — a plugin whose
 * state must be settled before the guest leaves (the garage socket still billed to the stay). The first refusal `{ status, body }`, or null.
 */
function departureRefusal(reservation) {
  for (const { hook } of liveHooks()) {
    const verdict = typeof hook.validateDeparture === 'function' ? hook.validateDeparture(reservation) : null;
    if (verdict && verdict.ok === false) return { status: verdict.status || 409, body: verdict.body || {} };
  }
  return null;
}

module.exports = {
  prepare, liveHooks, after, departureRefusal,
};
