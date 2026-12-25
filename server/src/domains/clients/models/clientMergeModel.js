/**
 * Merging a client record into the one that is open (specs/clients/client-purchases-and-merge.md rules 9-16): the preview the server computes, then the merge in ONE transaction —
 * every row pointing to the merged record moved (the core's through `clientPurchasesPort`, the plugins' through `clientMerge`), the empty fields of the kept record filled, the
 * merged record's history carried over with one line of the merge, the merged record deleted. Issued documents and the booking snapshots are never rewritten (rule 13).
 *
 *   preview(keptId, fromId) → { from, moves, fieldsTaken, fieldsDropped, blocked, version }   `blocked` = the tables no mover moves (the merge would be refused) | { refusal: { status, code, error } }
 *   merge(keptId, fromId, version, { source }) → { client } | { refusal }
 */
const database = require('../../../database');
const purchasesPort = require('../ports/clientPurchasesPort');
const pluginHost = require('../../settings/ports/pluginHost');
const clientHistoryModel = require('./clientHistoryModel');
const purchasesModel = require('./clientPurchasesModel');
const { sourceLabel, fullName } = require('../utils/clientAudit');

const text = (value) => String(value === null || value === undefined ? '' : value).trim();
const ADDRESS_COLUMNS = ['streetNumber', 'street', 'postalCode', 'city', 'address'];
const SEPARATOR = '\n---\n';

const refusal = (status, code, error) => ({ refusal: { status, code, error } });
const versionOf = (kept, from) => `${kept.updatedAt}|${from.updatedAt}`;

/** The columns the kept record takes from the merged one, and what is shown of it (rules 11, 13). Pure. */
function planFields(kept, from) {
  const sets = {};
  const taken = [];
  const dropped = [];
  const fill = (column, label) => {
    if (!text(from[column])) return;
    if (!text(kept[column])) {
      sets[column] = from[column];
      taken.push({ label, value: text(from[column]) });
    } else if (text(kept[column]).toLowerCase() !== text(from[column]).toLowerCase()) {
      dropped.push({ label, value: text(from[column]) });
    }
  };
  fill('email', 'E-mail');
  fill('phone', 'Téléphone');
  if (!ADDRESS_COLUMNS.some((column) => text(kept[column]))) {
    if (ADDRESS_COLUMNS.some((column) => text(from[column]))) {
      ADDRESS_COLUMNS.forEach((column) => { sets[column] = from[column] || ''; });
      taken.push({ label: 'Adresse', value: [from.address || [from.streetNumber, from.street].filter(Boolean).join(' '), from.postalCode, from.city].map(text).filter(Boolean).join(', ') });
    }
  } else if (ADDRESS_COLUMNS.some((column) => text(from[column])) && text(from.address) !== text(kept.address)) {
    dropped.push({ label: 'Adresse', value: [from.address, from.postalCode, from.city].map(text).filter(Boolean).join(', ') });
  }
  if (text(from.notes) && !text(kept.notes)) {
    sets.notes = from.notes;
    taken.push({ label: 'Notes', value: text(from.notes) });
  } else if (text(from.notes) && text(kept.notes) !== text(from.notes) && !text(kept.notes).includes(text(from.notes))) {
    sets.notes = `${text(kept.notes)}${SEPARATOR}${text(from.notes)}`;
    taken.push({ label: 'Notes (ajoutées à la suite)', value: text(from.notes) });
  }
  if (text(from.qontoClientId) && !text(kept.qontoClientId)) sets.qontoClientId = from.qontoClientId;
  // The unsubscribe link of an e-mail already sent keeps working: the kept record takes the token it lacks, else the merged one is written in the merge line (`keptByMergedToken`).
  let mergedToken = null;
  if (text(from.emailPreferencesToken)) {
    if (text(kept.emailPreferencesToken)) mergedToken = text(from.emailPreferencesToken);
    else sets.emailPreferencesToken = from.emailPreferencesToken;
  }
  // An opt-out is never lost: the more restrictive of the two wins (rule 11).
  if (from.marketingUnsubscribedAt && !kept.marketingUnsubscribedAt) {
    sets.marketingUnsubscribedAt = from.marketingUnsubscribedAt;
    taken.push({ label: 'Désabonnement des e-mails promotionnels', value: 'Conservé' });
  }
  if (Number(from.postStayEmailsDisabled) === 1 && Number(kept.postStayEmailsDisabled) !== 1) {
    sets.postStayEmailsDisabled = 1;
    taken.push({ label: 'E-mails après séjour', value: 'Désactivés' });
  }
  return { sets, taken, dropped, mergedToken };
}

function createModel(db) {
  const purchases = purchasesModel.create(db);
  const rowOf = (id) => db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(id));

  function check(keptId, fromId) {
    const kept = rowOf(keptId);
    const from = rowOf(fromId);
    if (!kept || !from) return { refusal: { status: 404, code: 'CLIENT_NOT_FOUND', error: 'Client non trouvé' } };
    if (Number(kept.id) === Number(from.id)) return refusal(409, 'MERGE_SELF', 'Une fiche ne peut pas être fusionnée avec elle-même.');
    if (Number(kept.isPassage) === 1 || Number(from.isPassage) === 1) {
      return refusal(409, 'MERGE_PASSAGE', 'Le client « Passage » regroupe les ventes sans nom : il ne peut pas être fusionné.');
    }
    return { kept, from };
  }

  function preview(keptId, fromId) {
    const checked = check(keptId, fromId);
    if (checked.refusal) return checked;
    const { kept, from } = checked;
    const { taken, dropped } = planFields(kept, from);
    const moves = [];
    const add = (label, count) => { if (count > 0) moves.push({ label, count }); };
    const owned = purchasesPort.countStays(db, from.id);
    add('Séjours', owned.stays);
    add('Devis', owned.devis);
    const lines = purchases.purchasesOf(from.id);
    const byLabel = new Map();
    lines.entries.flatMap((entry) => [entry, ...entry.children]).filter((entry) => entry.kind !== 'stay' && entry.kind !== 'sale').forEach((entry) => {
      byLabel.set(entry.kindLabel, (byLabel.get(entry.kindLabel) || 0) + 1);
    });
    byLabel.forEach((count, label) => add(label, count));
    add('Ventes', purchasesPort.countSales(db, from.id));
    add('E-mails envoyés', purchasesPort.countEmails(db, from.id));
    add("Lignes d'historique", clientHistoryModel.countClientHistory(db, from.id));
    return {
      from: { id: from.id, name: fullName(from) },
      moves,
      fieldsTaken: taken,
      fieldsDropped: dropped,
      blocked: blockedTables(from.id, kept.id),
      version: versionOf(kept, from),
    };
  }

  // Every move the merge makes, then the tables that still name the merged client: nobody moved them, so the merge would lose their rows (rule 14).
  function moveEverything(fromId, keptId) {
    purchasesPort.moveStays(db, fromId, keptId);
    purchasesPort.moveSales(db, fromId, keptId);
    purchasesPort.moveEmails(db, fromId, keptId);
    pluginHost.clientMerge({ fromId, toId: keptId });
    return purchasesPort.tablesStillNaming(db, fromId);
  }

  // The preview asks the same question as the merge by making the moves in a transaction it rolls back (rule 10).
  function blockedTables(fromId, keptId) {
    const rollback = new Error('rollback');
    try {
      db.transaction(() => { rollback.left = moveEverything(fromId, keptId); throw rollback; })();
    } catch (err) {
      if (err === rollback) return rollback.left;
      // A plugin that cannot move its rows would abort the merge too: the preview says so instead of failing.
      return [`${err && err.message ? err.message : 'échec d\'une extension'}`];
    }
    return [];
  }

  function merge(keptId, fromId, version, { source = { type: 'manual' } } = {}) {
    try {
      return db.transaction(() => {
        const checked = check(keptId, fromId);
        if (checked.refusal) return checked;
        const { kept, from } = checked;
        if (!version || version !== versionOf(kept, from)) return refusal(409, 'MERGE_STALE', "La fiche a changé, relancez l'aperçu.");
        const { sets, taken, mergedToken } = planFields(kept, from);
        const left = moveEverything(from.id, kept.id);
        if (left.length > 0) throw Object.assign(new Error(`MERGE_UNMOVED_ROWS: ${left.join(', ')}`), { code: 'MERGE_UNMOVED_ROWS' });
        clientHistoryModel.moveClientHistory(db, from.id, kept.id);
        const columns = Object.keys(sets);
        if (columns.length > 0) {
          db.prepare(`UPDATE clients SET ${columns.map((column) => `${column} = @${column}`).join(', ')}, updatedAt = datetime('now') WHERE id = @id`).run({ ...sets, id: kept.id });
        } else {
          db.prepare("UPDATE clients SET updatedAt = datetime('now') WHERE id = ?").run(kept.id);
        }
        const rows = [{ field: 'merge', label: `Fusion de la fiche #${from.id}`, kind: 'added', fromText: null, toText: fullName(from) }];
        taken.forEach(({ label, value }) => rows.push({ field: 'taken', label, kind: 'added', fromText: null, toText: value }));
        if (text(from.email)) rows.push({ field: 'mergedEmail', label: 'E-mail de la fiche fusionnée', kind: 'added', fromText: null, toText: text(from.email) });
        if (mergedToken) rows.push({ field: 'mergedEmailToken', label: 'Lien de désinscription de la fiche fusionnée', kind: 'added', fromText: null, toText: mergedToken });
        clientHistoryModel.insertClientHistory(db, kept.id, 'merge', sourceLabel({ type: 'merge', withId: from.id }), source.actor ? String(source.actor) : null, JSON.stringify(rows));
        db.prepare('DELETE FROM clients WHERE id = ?').run(from.id);
        return { client: rowOf(kept.id) };
      })();
    } catch (err) {
      if (err && err.code === 'MERGE_UNMOVED_ROWS') return refusal(409, err.code, `La fusion est refusée : des données de la fiche n'ont pas pu être déplacées (${err.message.split(': ')[1]}).`);
      throw err;
    }
  }

  return { preview, merge };
}

const defaultModel = createModel(database);
defaultModel.create = createModel;
defaultModel.planFields = planFields;

module.exports = defaultModel;
