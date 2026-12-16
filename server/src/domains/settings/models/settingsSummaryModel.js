// The counts of the settings summary (controllers/settingsSummaryController.js). A missing table throws, the caller keeps the row's name alone.
const catalogueFacts = require('../ports/catalogueFacts');

const count = (db, sql, ...args) => db.prepare(sql).get(...args).n;

const properties = (db) => catalogueFacts.countProperties(db);
const platforms = (db) => count(db, 'SELECT COUNT(*) AS n FROM platforms');
const activeOptions = (db) => catalogueFacts.countActiveOptions(db);
const resources = (db) => catalogueFacts.countResources(db);
const closuresFrom = (db, today) => count(db, 'SELECT COUNT(*) AS n FROM establishment_closures WHERE endDate >= ?', today);
const activeUsers = (db) => count(db, 'SELECT COUNT(*) AS n FROM users WHERE isActive = 1');
const lodgingTermsVersion = (db) => db.prepare("SELECT MAX(version) AS v FROM terms_versions WHERE activity = 'lodging'").get().v;

module.exports = { properties, platforms, activeOptions, resources, closuresFrom, activeUsers, lodgingTermsVersion };
