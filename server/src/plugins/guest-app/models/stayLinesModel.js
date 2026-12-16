/**
 * What the shop needs to know of a stay to sell to it (specs/guest-app/guest-app.md rules 25, 27): its channel and
 * the free units it was granted, the extras it already carries, and the end-of-stay complement state that
 * closes the mid-stay window, and the lines the app's orders sold. Read on the server only: none of it reaches a guest payload (rule 8).
 */

function parseJson(text, fallback) {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

function createStayLinesModel(db) {
  // The scope columns a composed stay's lines carry; a minimal schema without them reads every line as the stay's own.
  const hasScope = () => db.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'stayWide');
  return {
    ofStay(reservationId) {
      const id = Number(reservationId);
      const row = db.prepare(`
        SELECT id, kind, startDate, platform, tariffSnapshot, endOfStayComplementPaid, endOfStayComplementPaidCash
        FROM read_reservations WHERE id = ?
      `).get(id);
      if (!row) return null;
      const snapshot = parseJson(row.tariffSnapshot, null);
      const granted = snapshot && snapshot.grantedFreeUnitsByOption;
      return {
        window: {
          kind: row.kind,
          startDate: row.startDate,
          endOfStayComplementPaid: row.endOfStayComplementPaid,
          endOfStayComplementPaidCash: row.endOfStayComplementPaidCash,
        },
        platform: row.platform,
        grantedFreeUnitsByOption: granted && typeof granted === 'object' && !Array.isArray(granted) ? granted : null,
        optionLines: db.prepare(`SELECT optionId, quantity, billedUnits, offered, cardOccurrences${hasScope() ? ', propertyId, stayWide' : ''} FROM read_reservation_options WHERE reservationId = ?`).all(id)
          .map((line) => ({ ...line, cardOccurrences: parseJson(line.cardOccurrences, []) })),
        resourceLines: db.prepare('SELECT resourceId, quantity, sessions FROM read_reservation_resources WHERE reservationId = ?').all(id)
          .map((line) => ({ ...line, sessions: parseJson(line.sessions, []) })),
      };
    },

    /**
     * Rule 87 — the stored lines an order of this plugin sold (`orderRef = order:<id>:<n>`, pricing-components rule 13): which line of the fiche
     * each of its articles became, `{ orderId, kind, articleId, lineId, ref }`, the order's own lines first. A breakfast merged into the stay's
     * own line has none.
     */
    orderLines(reservationId) {
      const id = Number(reservationId);
      const read = (table, column, kind) => db.prepare(`SELECT lineId, ${column} AS articleId, orderRef${kind === 'resource' ? ', sessions' : ''} FROM ${table} WHERE reservationId = ? AND orderRef LIKE 'order:%'`).all(id)
        .map((row) => ({
          orderId: Number(/^order:(\d+)/.exec(row.orderRef)[1]), kind, articleId: Number(row.articleId), lineId: Number(row.lineId), orderRef: row.orderRef, ref: `${kind}:${row.lineId}`,
          ...(kind === 'resource' ? { sessionCount: parseJson(row.sessions, []).length } : {}),
        }));
      // Loop t1 AG-1 — the evening supplement an order sold is a custom line of the stay (rule 83): `kind: 'custom'`, no article. Loop t3 A3-1 — with the
      // stable key that names its bath (`evening:resource:<id>`) and its words, for a line written before the key existed.
      const customs = db.prepare("SELECT lineId, orderRef, fulfilmentRef, description FROM read_reservation_custom_options WHERE reservationId = ? AND orderRef LIKE 'order:%'").all(id)
        .map((row) => ({
          orderId: Number(/^order:(\d+)/.exec(row.orderRef)[1]), kind: 'custom', articleId: null, lineId: Number(row.lineId), orderRef: row.orderRef, ref: `custom:${row.lineId}`,
          fulfilmentRef: row.fulfilmentRef || null, description: row.description,
        }));
      return [...read('read_reservation_options', 'optionId', 'option'), ...read('read_reservation_resources', 'resourceId', 'resource'), ...customs].sort((a, b) => a.lineId - b.lineId);
    },
  };
}

module.exports = createStayLinesModel;
