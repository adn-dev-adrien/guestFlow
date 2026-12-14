// The property figures the terms variables are built from (controllers/termsController.js).

function propertiesForTerms(database, orderSql) {
  return database.prepare(`SELECT name, defaultCautionAmount FROM properties ${orderSql}`).all();
}

module.exports = { propertiesForTerms };
