const { defaultMarksStaysClosed } = require('../utils/icalClosedFeed');

// One-shot (`migrations.ical_feed_marks_stays_closed_v1`, run from database.js): every existing source
// whose platform reads « booking… » gets the setting the sync used to infer from the exact slug
// `booking`. Run once, so an operator who later unticks a source keeps it unticked. Returns the count.
function runClosedFeedMigration(database) {
  const tick = database.prepare('UPDATE ical_sources SET feedMarksStaysClosed = 1 WHERE id = ?');
  const ticked = database.prepare('SELECT id, platformKey, platformLabel, name FROM ical_sources').all()
    .filter((s) => defaultMarksStaysClosed(s.platformKey, s.platformLabel, s.name));
  ticked.forEach((s) => tick.run(s.id));
  return ticked.length;
}

module.exports = { runClosedFeedMigration };
