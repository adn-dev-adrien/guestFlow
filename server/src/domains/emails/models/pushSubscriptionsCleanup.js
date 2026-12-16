/** Push-subscription cleanups at runtime (specs/guest-app/pwa-push-notifications.md rule 13); the boot cleanup is `migrations/steps/baselineSeeds.js`. */

/** Removes every device one account registered. */
function dropDevicesOfUser(db, userId) {
  db.prepare('DELETE FROM push_subscriptions WHERE userId = ?').run(Number(userId));
}

/** Removes the devices the support accounts registered (an access that ended). */
function dropDevicesOfSupportAccounts(db) {
  db.prepare('DELETE FROM push_subscriptions WHERE userId IN (SELECT id FROM read_users WHERE isSupportAccount = 1)').run();
}

module.exports = { dropDevicesOfUser, dropDevicesOfSupportAccounts };
