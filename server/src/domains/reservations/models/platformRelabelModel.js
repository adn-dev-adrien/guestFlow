// Re-labelling of the platform / iCal source carried by reservations (platform merge, specs/platforms/platforms-and-ical-rework.md).

function distinctPlatforms(db) {
  return db.prepare("SELECT DISTINCT platform FROM reservations WHERE platform IS NOT NULL AND platform != ''").all();
}

function renamePlatform(db, targetName, platform) {
  return db.prepare('UPDATE reservations SET platform = ? WHERE platform = ?').run(targetName, platform).changes;
}

function repointSource(db, survivorId, victimId) {
  db.prepare('UPDATE reservations SET sourceIcalSourceId = ? WHERE sourceIcalSourceId = ?').run(survivorId, victimId);
}

function hasPlatform(db, platform) {
  return Boolean(db.prepare('SELECT 1 FROM reservations WHERE platform = ? LIMIT 1').get(platform));
}

module.exports = { distinctPlatforms, renamePlatform, repointSource, hasPlatform };
