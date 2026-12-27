/**
 * Operator absences model — sole DB access for `operator_absences` (specs/pricing/hourly-absences.md).
 * Moments are Europe/Paris wall clocks, `YYYY-MM-DDTHH:MM`, so they compare as text.
 *
 * `blockingRanges` is what a bath session is judged against: the absences, and the closures of every lodging
 * read as absences from 00:00 to 00:00 (rule 15). The shop reads the absences alone (`list`).
 *
 * Exports a default model bound to the production database, and a `create(db)` factory.
 */

const db = require('../../../database');

const DAY_MS = 86400000;
// An absence or a closure that ended a few days before a window can still hold the ignition of a cold session in it.
const MARGIN_DAYS = 7;

const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function createModel(database) {
  const SELECT = 'SELECT id, label, startAt, endAt, createdAt, updatedAt FROM operator_absences';

  /** Every absence in time order; `endingAfter` (a day or a moment) keeps those not over by then. */
  function list({ endingAfter = null } = {}) {
    return endingAfter
      ? database.prepare(`${SELECT} WHERE endAt > ? ORDER BY startAt, id`).all(String(endingAfter))
      : database.prepare(`${SELECT} ORDER BY startAt, id`).all();
  }

  const findById = (id) => database.prepare(`${SELECT} WHERE id = ?`).get(Number(id)) || null;

  const findOverlap = (startAt, endAt, excludeId = null) => database
    .prepare(`${SELECT} WHERE startAt < ? AND endAt > ? AND id != ? ORDER BY startAt LIMIT 1`)
    .get(String(endAt), String(startAt), excludeId == null ? 0 : Number(excludeId)) || null;

  function insert({ label, startAt, endAt }) {
    const result = database.prepare("INSERT INTO operator_absences (label, startAt, endAt, updatedAt) VALUES (?, ?, ?, datetime('now'))")
      .run(String(label || 'Absence'), String(startAt), String(endAt));
    return { id: Number(result.lastInsertRowid) };
  }

  const update = (id, { label, startAt, endAt }) => database
    .prepare("UPDATE operator_absences SET label = ?, startAt = ?, endAt = ?, updatedAt = datetime('now') WHERE id = ?")
    .run(String(label || 'Absence'), String(startAt), String(endAt), Number(id)).changes > 0;

  const remove = (id) => database.prepare('DELETE FROM operator_absences WHERE id = ?').run(Number(id)).changes > 0;

  /** Rules 5, 6, 15 — `[{ startAt, endAt }]` that may refuse a session of the days [from, to]. */
  function blockingRanges({ from, to }) {
    const since = shiftDay(from, -MARGIN_DAYS);
    const until = shiftDay(to || from, MARGIN_DAYS);
    const absences = database.prepare('SELECT startAt, endAt FROM operator_absences WHERE endAt > ? AND startAt < ? ORDER BY startAt')
      .all(`${since}T00:00`, `${until}T00:00`);
    const closures = database.prepare('SELECT startDate, endDate FROM establishment_closures WHERE propertyId IS NULL AND endDate > ? AND startDate < ? ORDER BY startDate')
      .all(since, until)
      .map((c) => ({ startAt: `${c.startDate}T00:00`, endAt: `${c.endDate}T00:00` }));
    return [...absences, ...closures];
  }

  return {
    list, findById, findOverlap, insert, update, delete: remove, blockingRanges,
  };
}

const defaultModel = createModel(db);
defaultModel.create = createModel;

module.exports = defaultModel;
