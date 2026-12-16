// The property figures the terms variables are built from (controllers/termsController.js).
const catalogueFacts = require('../ports/catalogueFacts');

const propertiesForTerms = (database, orderSql) => catalogueFacts.propertiesForTerms(database, orderSql);

module.exports = { propertiesForTerms };
