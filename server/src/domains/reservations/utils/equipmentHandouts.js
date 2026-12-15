/**
 * The per-person equipment that sessions hand out (specs/linen/bathrobe-stay-option.md rule 18). A plugin declares it with `ctx.equipmentHandouts`; the laundry
 * reads it here, from every live plugin, and names no resource. Plugin absent or off: nothing is handed out.
 *
 * Row shape: { date ('YYYY-MM-DD'), units (whole number > 0), optionId, reservationId (the stay a hosted session belongs to, else null) } — one row per session and article, on the session's date.
 */

const { registry } = require('../../settings/ports/pluginHost');

// A switched-off plugin contributes nothing; a throwing one is logged and skipped, so the stays still count.
function list({ from, to }, logger = console) {
  const out = [];
  registry.all().forEach((r) => {
    if (!r.equipmentHandouts || !registry.isLive(r.id)) return;
    try {
      (r.equipmentHandouts({ from, to }) || []).forEach((row) => {
        if (row && /^\d{4}-\d{2}-\d{2}$/.test(String(row.date)) && Number(row.units) > 0 && Number(row.optionId) > 0) out.push({ date: String(row.date), units: Math.floor(Number(row.units)), optionId: Number(row.optionId), reservationId: row.reservationId == null ? null : Number(row.reservationId) });
      });
    } catch (err) {
      logger.error(`[equipmentHandouts] ${r.id} threw:`, err && err.message);
    }
  });
  return out;
}

module.exports = { list };
