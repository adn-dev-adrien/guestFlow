/**
 * Devis history — the audit trail of a devis: snapshots (from the DB or from a payload), the
 * field-by-field diff, the history entry write and the read for the history tab.
 * Built by `devisModel.js` on the shared model context.
 */

const { buildHistoryRows } = require('../../reservations/utils/reservationAudit');
const { stayDiscountOf, stayDiscountHistoryText } = require('../../pricing/utils/stayDiscountInput');
const { buildHistoryNameContext } = require('../../reservations/models/historyNamesModel');
const { roundMoneyStrict } = require('../../../shared/money');
const reservationWrites = require('../../reservations/models/devisWritesModel');

const DEVIS_HISTORY_FIELD_LABELS = {
  propertyId: 'Logement', clientId: 'Client', startDate: 'Date arrivée', endDate: 'Date départ',
  adults: 'Adultes', children: 'Enfants', teens: 'Ados', babies: 'Bébés',
  singleBeds: 'Lits simples', doubleBeds: 'Lits doubles', babyBeds: 'Lits bébé',
  checkInTime: 'Heure arrivée', checkOutTime: 'Heure départ', platform: 'Plateforme',
  totalPrice: 'Prix hébergement', customPrice: 'Prix personnalisé', touristTaxRate: 'Taux taxe de séjour',
  touristTaxTotal: 'Taxe de séjour', discountPercent: 'Réduction (%)', stayDiscount: 'Réduction sur le séjour', finalPrice: 'Prix final',
  depositAmount: 'Acompte', depositDueDate: 'Date acompte', balanceAmount: 'Solde',
  balanceDueDate: 'Date solde', status: 'Statut', notes: 'Notes',
};

function buildDevisHistory(ctx) {
  const { database } = ctx;
  // ---- audit / history ----
  function normalizeDevisHistoryValue(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'number') return roundMoneyStrict(value);
    return value;
  }

  function snapshotFromDb(devisId) {
    const row = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(devisId);
    if (!row) return null;
    return {
      propertyId: Number(row.propertyId), clientId: Number(row.clientId),
      startDate: row.startDate || null, endDate: row.endDate || null,
      adults: Number(row.adults || 0), children: Number(row.children || 0), teens: Number(row.teens || 0), babies: Number(row.babies || 0),
      singleBeds: row.singleBeds === null ? null : Number(row.singleBeds),
      doubleBeds: row.doubleBeds === null ? null : Number(row.doubleBeds),
      babyBeds: row.babyBeds === null ? null : Number(row.babyBeds),
      checkInTime: row.checkInTime || null, checkOutTime: row.checkOutTime || null, platform: row.platform || null,
      totalPrice: Number(row.totalPrice || 0), customPrice: row.customPrice == null ? null : Number(row.customPrice),
      touristTaxRate: Number(row.touristTaxRate || 0), touristTaxTotal: Number(row.touristTaxTotal || 0),
      discountPercent: Number(row.discountPercent || 0), stayDiscount: stayDiscountHistoryText(stayDiscountOf(row)),
      finalPrice: Number(row.finalPrice || 0),
      depositAmount: Number(row.depositAmount || 0), depositDueDate: row.depositDueDate || null,
      balanceAmount: Number(row.balanceAmount || 0), balanceDueDate: row.balanceDueDate || null,
      status: row.devisStatus || null, notes: row.notes || null,
    };
  }

  function computeAuditChanges(beforeSnapshot, afterSnapshot) {
    const changes = [];
    Object.keys(DEVIS_HISTORY_FIELD_LABELS).forEach((key) => {
      const before = normalizeDevisHistoryValue(beforeSnapshot?.[key]);
      const after = normalizeDevisHistoryValue(afterSnapshot?.[key]);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        changes.push({ field: key, label: DEVIS_HISTORY_FIELD_LABELS[key] || key, from: before, to: after });
      }
    });
    return changes;
  }

  function addHistoryEntry(devisId, eventType, changes) {
    reservationWrites.insertReservationHistory(database, devisId, eventType, JSON.stringify(changes || []));
  }

  function getHistory(id) {
    const devis = database.prepare("SELECT id FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!devis) return null;
    const names = buildHistoryNameContext(database);
    return database.prepare('SELECT id, eventType, changedFields, createdAt FROM read_reservation_history WHERE reservationId = ? ORDER BY createdAt DESC').all(Number(id))
      .map((row) => {
        let stored = [];
        try { stored = JSON.parse(row.changedFields || '[]'); } catch { stored = []; }
        const { changes, derived } = buildHistoryRows(stored, names);
        return { id: row.id, eventType: row.eventType, createdAt: row.createdAt, changes, derived };
      });
  }

  return { snapshotFromDb, computeAuditChanges, addHistoryEntry, getHistory };
}

module.exports = { buildDevisHistory };
