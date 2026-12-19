/**
 * One-off repair of the quotes a bank transfer converted before the transfer path settled the prepaid money
 * (specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 6): the hold they took was never turned into a redeem, so the
 * voucher stayed « Réservé sur une fiche » for ever. Each such stay is settled as rule 5 would have done: the source redeems what
 * the stay takes and, when the stay has no settlement yet, each paid bucket gets its prepaid line beside the transfer line for the
 * rest. A stay already holding settlements gets the redeem only. A quote whose stay was cancelled gives its hold back. No amount a guest
 * paid is changed, no flag is touched. Run once (the ledger remembers it), once the plugins are registered: the sources are the live ones.
 */

const prepaidSources = require('../../domains/finance/utils/prepaidSources');
const prepaidReceipts = require('../../domains/finance/utils/prepaidReceipts');
const ledger = require('../../db/migrationLedger');

const MARKER = 'prepaid-hold-repair:v1';

function repairOne(database, { devisId, stayId, kind }, held) {
  if (kind !== 'reservation') {
    prepaidSources.releaseFor(devisId, 'repaired');
    return 'released';
  }
  const stay = database.prepare('SELECT depositPaidDate, balancePaidDate, depositAmount, balanceAmount FROM read_reservations WHERE id = ?').get(stayId);
  const paidDate = String(stay.balancePaidDate || stay.depositPaidDate || new Date().toISOString()).slice(0, 10);
  const hasSettlements = database.prepare('SELECT 1 FROM read_payment_settlements WHERE reservationId = ? LIMIT 1').get(stayId);
  if (!hasSettlements) {
    const receivable = Math.round((Number(stay.depositAmount || 0) + Number(stay.balanceAmount || 0)) * 100);
    prepaidReceipts.settleAtConversion({
      database, devisId, stayId, linkType: 'full', linkCents: Math.max(0, receivable - held), linkMethod: 'transfer', paidDate,
    });
    return 'settled';
  }
  const source = prepaidSources.byKind(prepaidSources.heldFor(devisId)[0].source);
  const used = Math.min(held, Math.round((Number(stay.depositAmount || 0) + Number(stay.balanceAmount || 0)) * 100));
  source.settle({
    devisId, reservationId: stayId, amountCents: used, paidDate,
  });
  return 'redeemed';
}

/** → the stays repaired, `[{ devisId, stayId, outcome }]`; nothing to do (no live source, or none to repair) writes nothing and records the marker. */
function run(database, { log = console.log } = {}) { // eslint-disable-line no-console
  // With no live source nothing can be redeemed: a later boot, plugin on, does it.
  if (ledger.isRecorded(database, MARKER) || prepaidSources.liveSources().length === 0) return [];
  const converted = database.prepare("SELECT d.id AS devisId, d.convertedReservationId AS stayId, s.kind AS kind FROM read_reservations d JOIN read_reservations s ON s.id = d.convertedReservationId WHERE d.kind = 'devis'").all();
  const repaired = [];
  database.transaction(() => {
    converted.forEach((row) => {
      const held = prepaidSources.heldCentsFor(row.devisId);
      if (!(held > 0)) return;
      repaired.push({ devisId: row.devisId, stayId: row.stayId, outcome: repairOne(database, row, held) });
    });
    ledger.record(database, MARKER);
  })();
  repaired.forEach((r) => log(`[migration:prepaid-hold-repair] séjour ${r.stayId} (devis ${r.devisId}) : bon ${r.outcome}`));
  return repaired;
}

module.exports = { run, MARKER };
