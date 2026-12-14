const path = require('path');

/**
 * Sends an absolute file path through `{ root }` so `send` judges dotfiles only on the part below the root:
 * an install or data folder under a hidden directory is not refused with a 404. `downloadName` makes it an attachment.
 */
function sendRooted(res, absPath, { downloadName, callback } = {}) {
  const root = path.dirname(absPath);
  const name = path.basename(absPath);
  return downloadName ? res.download(name, downloadName, { root }, callback) : res.sendFile(name, { root }, callback);
}

module.exports = { sendRooted };
