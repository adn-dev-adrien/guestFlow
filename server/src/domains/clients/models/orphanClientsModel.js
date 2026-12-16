// Clients left without any reservation once a property (and its stays) is deleted.
const { noResourceBookingSql } = require('../utils/deletionGuard');
const clientStays = require('../ports/clientStays');

function deleteOrphans(database, clientIds) {
  const orphans = clientStays.listClientIdsWithoutStay(database, clientIds);
  if (orphans.length === 0) return;
  const placeholders = orphans.map(() => '?').join(',');
  database.prepare(`
            DELETE FROM clients
            WHERE id IN (${placeholders})${noResourceBookingSql(database, 'clients')}
          `).run(...orphans);
}

module.exports = { deleteOrphans };
