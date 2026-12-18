// Price-gate tooling only: the `hourly-resources` migration `explicit_hourly_rates_v13` (v4.8.0) that makes every price of a bath explicit. It brings a COPY OF PRODUCTION captured before it up to date,
// as the boot of a real database did. The migration itself is gone from the plugin (specs/tech/prune-run-migrations.md rule 13); the gate fixtures are older than v4.8.0, so it keeps it.

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const hasColumn = (db, table, column) => hasTable(db, table)
  && db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

const NEXT_RATE_COLUMNS = ['hourlyNextDayRate', 'hourlyNextEveningRate', 'hourlyExternalNextDayRate', 'hourlyExternalNextEveningRate'];

// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 4 — every price of an hourly resource explicit, so nothing changes on the day of the update: each empty
// following-hours rate takes its first-hour rate, each outside first-hour rate at 0 takes the guests' rate it used to fall back to (a resource sold outside only: one that is not keeps its week columns, the guests' live rate
// serving a lodging with no stay as before), the weekend grid copies the week grid wherever the week grid is set and the weekend value is empty (every hourly resource of the planning, a captured weekend value never overwritten), and a per-lodging price (withdrawn for an hourly resource of the planning — one with no planning card keeps its prices) is dropped — the log names the lodging and the price.
const WEEKEND_COLUMNS = ['hourlyExternalWeekendDayRate', 'hourlyExternalWeekendEveningRate', 'hourlyExternalWeekendNextDayRate', 'hourlyExternalWeekendNextEveningRate'];

function explicitHourlyRates(db) {
  if (!hasTable(db, 'resources') || !hasColumn(db, 'resources', 'priceType') || !hasColumn(db, 'resources', 'showsPlanningCard')) return;
  [...NEXT_RATE_COLUMNS, ...WEEKEND_COLUMNS].forEach((column) => {
    if (!hasColumn(db, 'resources', column)) db.exec(`ALTER TABLE resources ADD COLUMN ${column} REAL`);
  });
  const rows = db.prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1").all();
  const writeGuests = db.prepare('UPDATE resources SET hourlyNextDayRate = @nd, hourlyNextEveningRate = @ne WHERE id = @id');
  const writeOutside = db.prepare(`UPDATE resources SET hourlyExternalDayRate = @xd, hourlyExternalEveningRate = @xe, hourlyExternalNextDayRate = @xnd, hourlyExternalNextEveningRate = @xne,
    hourlyExternalWeekendDayRate = @wd, hourlyExternalWeekendEveningRate = @we, hourlyExternalWeekendNextDayRate = @wnd, hourlyExternalWeekendNextEveningRate = @wne WHERE id = @id`);
  const present = (value) => value !== null && value !== undefined && value !== '';
  rows.forEach((row) => {
    const day = Number(row.price) || 0;
    const evening = Number(row.hourlyEveningRate) || 0;
    const guestEvening = evening > 0 ? evening : day;
    writeGuests.run({
      id: row.id,
      nd: present(row.hourlyNextDayRate) ? Number(row.hourlyNextDayRate) : day,
      ne: present(row.hourlyNextEveningRate) ? Number(row.hourlyNextEveningRate) : guestEvening,
    });
    // Only a resource sold outside has its empty or 0 outside first hours filled from the guests' rate (K9): one that is not keeps its week columns as they are, the guests' live rate serving
    // a lodging with no stay as before. The weekend columns copy the week ones wherever those are set, for every hourly resource of the planning, and a captured weekend value is never overwritten.
    const soldOutside = Number(row.sellableExternally) === 1;
    const storedDay = Number(row.hourlyExternalDayRate) || 0;
    const storedEvening = Number(row.hourlyExternalEveningRate) || 0;
    const xd = soldOutside && !(storedDay > 0) ? day : storedDay;
    const xe = soldOutside && !(storedEvening > 0) ? (evening > 0 ? evening : xd) : storedEvening;
    const following = (value, firstHour) => (present(value) ? Number(value) : (soldOutside ? firstHour : null));
    const xnd = following(row.hourlyExternalNextDayRate, xd);
    const xne = following(row.hourlyExternalNextEveningRate, xe);
    const weekendFrom = (value, weekValue) => (present(value) ? Number(value) : weekValue);
    writeOutside.run({
      id: row.id,
      xd,
      xe,
      xnd,
      xne,
      wd: weekendFrom(row.hourlyExternalWeekendDayRate, xd > 0 ? xd : null),
      we: weekendFrom(row.hourlyExternalWeekendEveningRate, xe > 0 ? xe : null),
      wnd: weekendFrom(row.hourlyExternalWeekendNextDayRate, xnd),
      wne: weekendFrom(row.hourlyExternalWeekendNextEveningRate, xne),
    });
  });
  if (!hasTable(db, 'property_resource_prices') || !hasTable(db, 'properties')) return;
  const dropped = db.prepare(`SELECT prp.propertyId, prp.resourceId, prp.price, p.name AS propertyName, r.name AS resourceName FROM read_property_resource_prices prp
    JOIN read_resources r ON r.id = prp.resourceId JOIN read_properties p ON p.id = prp.propertyId WHERE r.priceType = 'per_hour' AND r.showsPlanningCard = 1 AND prp.price IS NOT NULL`).all();
  dropped.forEach((line) => {
    console.log(`[hourly-resources] lodging "${line.propertyName}" (#${line.propertyId}): its price ${line.price} € on "${line.resourceName}" (#${line.resourceId}) is dropped — the resource's own grid applies.`);
  });
  db.exec("UPDATE property_resource_prices SET price = NULL WHERE price IS NOT NULL AND resourceId IN (SELECT id FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1)");
}

module.exports = { explicitHourlyRates };
