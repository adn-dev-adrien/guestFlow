/**
 * Dated periods of the commission settings (specs/platforms/platform-host-statement-and-commission-vat.md rule 30): a platform's
 * VAT regime and account, the commission VAT rate and the default account apply FROM THE MONTH they were chosen, like the sales VAT
 * regime periods — a month already exported never changes because of a later setting.
 *
 * Stored as one JSON value of `plugin_settings` (never declared: not an operator setting of the generic page):
 *   { platforms: { '<platform id>': [{ from: 'YYYY-MM', regime, account }] }, defaults: [{ from, vatRateCommission, defaultAccount }] }
 * Absent ⇒ the live values are the open period from the earliest month (idempotent, nothing exported today moves): the first change
 * seeds that open period with the values it replaces (`from` = EARLIEST), then opens the new one.
 */

const PLUGIN_ID = 'accounting-export';
const KEY = 'commissionPeriods';
const EARLIEST = '0000-00';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function read(database) {
  try {
    const row = database.prepare('SELECT value FROM plugin_settings WHERE plugin_id = ? AND key = ?').get(PLUGIN_ID, KEY);
    const parsed = row ? JSON.parse(row.value) : null;
    return {
      platforms: parsed && typeof parsed.platforms === 'object' && parsed.platforms ? parsed.platforms : {},
      defaults: parsed && Array.isArray(parsed.defaults) ? parsed.defaults : [],
    };
  } catch {
    return { platforms: {}, defaults: [] };
  }
}

function write(database, periods) {
  database.prepare(`
    INSERT INTO plugin_settings (plugin_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(PLUGIN_ID, KEY, JSON.stringify(periods));
}

const monthOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

// One list, with `next` taking effect from `month`: the open period is seeded with `previous` first, and a period already starting that month is replaced.
function opened(list, previous, next, month) {
  const base = list && list.length ? list : [{ from: EARLIEST, ...previous }];
  return [...base.filter((p) => p.from !== month), { from: month, ...next }].sort((a, b) => a.from.localeCompare(b.from));
}

// « à partir de décembre 2026 », or null while the setting has never changed (or only seeded the open period).
function labelOf(list) {
  const last = list && list.length ? list[list.length - 1] : null;
  if (!last || last.from === EARLIEST) return null;
  const [year, month] = last.from.split('-');
  return `À partir de ${MONTHS[Number(month) - 1]} ${year}`;
}

module.exports = { read, write, monthOf, opened, labelOf, EARLIEST };
