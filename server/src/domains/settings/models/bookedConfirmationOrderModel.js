// `app_settings.bookedConfirmationOrder`, the order of the « réservé » mentions (emails/models/emailMentionsModel.js).

function writeOrderStatement(database) {
  return database.prepare(`
    INSERT INTO app_settings (id, bookedConfirmationOrder) VALUES (1, ?)
    ON CONFLICT (id) DO UPDATE SET bookedConfirmationOrder = excluded.bookedConfirmationOrder
  `);
}

module.exports = { writeOrderStatement };
