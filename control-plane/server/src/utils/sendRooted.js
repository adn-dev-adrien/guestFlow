const path = require('path');

/**
 * Sends an absolute file path through `{ root }` so `send` judges dotfiles only on the part below the root: a console installed
 * (or keeping its data) under a hidden folder is not refused with a 404 (specs/tech/express-5-upgrade.md rule 12). `downloadName`
 * makes it an attachment. Same contract as the server's `utils/sendRooted`; the console is its own package and imports nothing from it.
 */
function sendRooted(res, absPath, { downloadName, callback } = {}) {
  const root = path.dirname(absPath);
  const name = path.basename(absPath);
  return downloadName ? res.download(name, downloadName, { root }, callback) : res.sendFile(name, { root }, callback);
}

module.exports = { sendRooted };
