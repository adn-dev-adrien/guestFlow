/**
 * The « Achats » of a client (specs/clients/client-purchases-and-merge.md rules 1-8): the stays and the sales through the clients' `clientPurchasesPort`, the plugins' lines
 * through the plugin host, shaped by `utils/clientPurchasesShape.js`.
 *
 *   purchasesOf(clientId) → { count, totalCents, summaryLabel, incomplete, entries } | null (no such client)
 *   mergedEmailsOf(clientId) → the e-mail addresses of the records merged into the client (kept in the merge lines of its history, rule 15), lower-cased
 */
const database = require('../../../database');
const purchasesPort = require('../ports/clientPurchasesPort');
const pluginHost = require('../../settings/ports/pluginHost');
const clientHistoryModel = require('./clientHistoryModel');
const { shape } = require('../utils/clientPurchasesShape');
const { todayIso } = require('../../../shared/localDate');

const normalised = (email) => String(email || '').trim().toLowerCase();

function createModel(db) {
  function mergedEmailsOf(clientId) {
    const emails = [];
    clientHistoryModel.listMergeChanges(db, clientId).forEach((json) => {
      try {
        JSON.parse(json || '[]').forEach((row) => {
          if (row && row.field === 'mergedEmail' && normalised(row.toText)) emails.push(normalised(row.toText));
        });
      } catch { /* a line this code did not write */ }
    });
    return emails;
  }

  function purchasesOf(clientId, { today = todayIso() } = {}) {
    const client = db.prepare('SELECT id, email FROM clients WHERE id = ?').get(Number(clientId));
    if (!client) return null;
    const emails = [...new Set([normalised(client.email), ...mergedEmailsOf(client.id)].filter(Boolean))];
    const stays = purchasesPort.stays(db, client.id);
    const { entries, incomplete } = pluginHost.clientPurchases({ clientId: client.id, email: normalised(client.email), emails, keys: stays.map((stay) => `reservation:${stay.id}`) });
    const shaped = shape({ stays, stayBaths: purchasesPort.stayBaths(db, client.id), sales: purchasesPort.sales(db, client.id), plugin: entries, today });
    return { ...shaped, incomplete };
  }

  return { purchasesOf, mergedEmailsOf };
}

const defaultModel = createModel(database);
defaultModel.create = createModel;

module.exports = defaultModel;
