const path = require('path');

/**
 * The built client's index.html for every non-API path. Sent with `{ root }` so an install under a hidden
 * folder (a path component starting with a dot) is not refused as a dotfile: only the part below the build is checked.
 */
function buildClientIndexHandler(clientIndexPath) {
  return (_req, res) => res.sendFile(path.basename(clientIndexPath), { root: path.dirname(clientIndexPath) });
}

module.exports = { buildClientIndexHandler };
