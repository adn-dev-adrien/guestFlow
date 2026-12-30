/**
 * The visitor context of the public API, which also keeps the version of the site connector
 * (specs/plugins/plugin-updates-signalled.md rule 13). `shared/visitorContext` knows no domain; this wraps it.
 */

const visitorContext = require('../../../shared/visitorContext');
const updateStateModel = require('../models/updateStateModel');

function connectorVisitorContext(req, res, next) {
  visitorContext(req, res, () => {
    const version = req.visitor.pluginVersion; // '' when absent, malformed or not the website
    if (version) {
      try {
        updateStateModel.recordConnectorVersion(version);
      } catch (err) {
        console.warn(`[update] version du connecteur non enregistrée : ${err.message}`);
      }
    }
    next();
  });
}

module.exports = connectorVisitorContext;
module.exports.readVisitor = visitorContext.readVisitor;
