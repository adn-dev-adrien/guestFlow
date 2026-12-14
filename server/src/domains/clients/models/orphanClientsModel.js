// Clients left without any reservation once a property (and its stays) is deleted.
const { noResourceBookingSql } = require('../utils/deletionGuard');

function deleteOrphans(database, clientIds) {
  const placeholders = clientIds.map(() => '?').join(',');
  database.prepare(`
            DELETE FROM clients
            WHERE id IN (${placeholders})
              AND NOT EXISTS (SELECT 1 FROM reservations WHERE clientId = clients.id)${noResourceBookingSql(database, 'clients')}
          `).run(...clientIds);
}

module.exports = { deleteOrphans };
