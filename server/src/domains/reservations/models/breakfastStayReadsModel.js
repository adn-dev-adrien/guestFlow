// What the breakfast planning reads of the stays and their option lines, which sit above the catalogue: the reservations domain
// prepares the two statements, `catalogue/ports/reservations.js` hands them to `breakfastModel` (specs/tech/owner-read-views.md, rule 6).
// Same text as the catalogue ran; the catalogue and client tables are read through their views.

/**
 * `{ stmt, forReservationStmt }`: the eligible stays of a date window, and one stay (the breakfast SAS page).
 * @param {import('better-sqlite3').Database} database
 */
function prepareBreakfastReads(database) {
  // Breakfast now carries the generic per-day occurrence selection (specs/breakfast-option-planning-
  // card.md): when the reservation's breakfast option has `cardOccurrences`, the card is driven by the
  // CHECKED days × their hour (not the automatic morning window). Guarded so minimal test schemas
  // without the column fall back to the window. The subquery picks the breakfast option's stored
  // occurrences for the reservation.
  const HAS_CARD_OCCURRENCES = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'cardOccurrences'); }
    catch { return false; }
  })();
  const occSelect = HAS_CARD_OCCURRENCES
    ? `, (SELECT group_concat(ro3.cardOccurrences, char(30)) FROM reservation_options ro3 JOIN read_options o3 ON o3.id = ro3.optionId
         WHERE ro3.reservationId = res.id AND o3.autoOptionType = 'breakfast'
           AND ro3.cardOccurrences IS NOT NULL AND TRIM(ro3.cardOccurrences) != '') AS breakfastCardOccurrences`
    : ', NULL AS breakfastCardOccurrences';

  // Is the breakfast option occurrence-driven? Decides how `quantity` must be read (see the head
  // comment, rule 5). Guarded so a minimal test schema without the column reads as legacy.
  const HAS_SHOWS_PLANNING_CARD = (() => {
    try { return database.prepare('PRAGMA table_info(options)').all().some((c) => c.name === 'showsPlanningCard'); }
    catch { return false; }
  })();
  const cardDrivenExpr = HAS_SHOWS_PLANNING_CARD ? 'COALESCE(o.showsPlanningCard, 0)' : '0';

  // How many breakfasts are served each morning when the guests did not all take it
  // (specs/options/card-option-served-persons.md §3.4 rule 16). NULL = the whole party. Guarded like the
  // rest: a minimal schema without the column simply keeps serving the party.
  const HAS_CARD_PERSONS = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'cardPersons'); }
    catch { return false; }
  })();
  const cardPersonsExpr = HAS_CARD_PERSONS ? 'ro.cardPersons' : 'NULL';

  // Eligibility sub-query, shared by the windowed and the single-reservation statements: source 1 =
  // explicit reservation_options entry, source 2 = property default fallback when no explicit row
  // exists. `qtySum` collapses to the explicit value when present (source 2 is suppressed by NOT
  // EXISTS) and to 1.0 otherwise; `cardDriven` flags the occurrence-driven regime (never set by the
  // property-default fallback, which has no scheduled mornings).
  const eligibilitySubQuery = `
    SELECT reservationId, SUM(qtySum) AS qtySum, MAX(cardDriven) AS cardDriven, MAX(cardPersons) AS cardPersons
    FROM (
      SELECT ro.reservationId,
             COALESCE(ro.quantity, 0) AS qtySum,
             ${cardDrivenExpr} AS cardDriven,
             ${cardPersonsExpr} AS cardPersons
        FROM reservation_options ro
        JOIN read_options o ON o.id = ro.optionId
       WHERE o.autoOptionType = 'breakfast'

      UNION ALL

      SELECT res2.id AS reservationId,
             1.0 AS qtySum,
             0 AS cardDriven,
             NULL AS cardPersons
        FROM reservations res2
        JOIN read_property_option_defaults pod ON pod.propertyId = res2.propertyId
        JOIN read_options o ON o.id = pod.optionId
       WHERE o.autoOptionType = 'breakfast'
         AND NOT EXISTS (
           SELECT 1 FROM reservation_options ro2
           JOIN read_options o2 ON o2.id = ro2.optionId
           WHERE ro2.reservationId = res2.id
             AND o2.autoOptionType = 'breakfast'
         )
    ) sources
    GROUP BY reservationId`;

  // Eligible reservations in (or overlapping with) the [from, to] window. Same UNION ALL
  // shape as `laundryModel.sumBathroomStmt` — see `eligibilitySubQuery` above.
  const stmt = database.prepare(`
    SELECT
      res.id AS reservationId,
      res.startDate, res.endDate,
      res.adults, res.teens, res.children,
      COALESCE(cli.firstName, '') AS firstName,
      COALESCE(cli.lastName,  '') AS lastName,
      res.propertyId AS propertyId,
      COALESCE(prop.name, '') AS propertyName,
      res.breakfastTime AS reservationBreakfastTime,
      res.breakfastCoffee AS coffee,
      res.breakfastTea AS tea,
      res.breakfastChocolate AS chocolate,
      res.breakfastMilk AS milk,
      res.breakfastPastries AS pastries,
      res.breakfastCereals AS cereals,
      res.breakfastBread AS bread,
      res.breakfastNotifiedDate AS notifiedDate,
      res.breakfastNote AS note,
      sub.qtySum AS qtySum,
      sub.cardDriven AS cardDriven,
      sub.cardPersons AS cardPersons
      ${occSelect}
    FROM reservations res
    JOIN (${eligibilitySubQuery}
    ) sub ON sub.reservationId = res.id
    LEFT JOIN read_clients   cli  ON cli.id  = res.clientId
    LEFT JOIN read_properties prop ON prop.id = res.propertyId
    WHERE res.kind = 'reservation'
      AND res.startDate < ?   -- to:   exclude reservations starting after the window
      AND res.endDate   >= ?  -- from: departure-day morning included (rule 4: breakfast is served
                              -- on endDate). Was a strict '>' — a from=to=endDate window (breakfast
                              -- push runner, prep-popup deep-link) silently dropped the item.
  `);

  // Single-reservation variant of `stmt` (no date window) — drives the breakfast SAS page.
  // INNER JOIN on the eligibility sub-query: no row ⇒ breakfast not applicable to this reservation.
  // The column is new (arrival-sas-rework rule 27): a minimal test schema may predate it.
  const composedAtSelect = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'breakfastComposedAt') ? 'res.breakfastComposedAt' : 'NULL';
  const forReservationStmt = database.prepare(`
    SELECT
      res.id AS reservationId,
      res.adults, res.teens, res.children,
      res.breakfastTime AS reservationBreakfastTime,
      res.breakfastCoffee AS coffee,
      res.breakfastTea AS tea,
      res.breakfastChocolate AS chocolate,
      res.breakfastMilk AS milk,
      res.breakfastPastries AS pastries,
      res.breakfastCereals AS cereals,
      res.breakfastBread AS bread,
      res.arrivalSasDoneAt AS arrivalSasDoneAt,
      ${composedAtSelect} AS composedAt,
      res.breakfastNote AS note,
      sub.qtySum AS qtySum,
      sub.cardDriven AS cardDriven,
      sub.cardPersons AS cardPersons
      ${occSelect}
    FROM reservations res
    JOIN (${eligibilitySubQuery}
    ) sub ON sub.reservationId = res.id
    WHERE res.id = ? AND res.kind = 'reservation'
  `);
  return { stmt, forReservationStmt };
}

module.exports = { prepareBreakfastReads };
