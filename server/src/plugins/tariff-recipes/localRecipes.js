/**
 * Where the local recipes live, and the boot step that makes the bundled ones local
 * (specs/pricing/tariff-recipes.md rule 70).
 */

const fs = require('fs');
const path = require('path');

const BUNDLED_DIR = path.join(__dirname, 'recipes');

/** `<data dir>/recipes` beside the SQLite file, or GUESTFLOW_RECIPES_DIR. */
function resolveLocalDir(dbPath) {
  return process.env.GUESTFLOW_RECIPES_DIR || path.join(path.dirname(dbPath), 'recipes');
}

function idOf(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).id; } catch { return undefined; }
}

/**
 * Copies every bundled recipe file into `localDir`, byte for byte. Never overwrites: a file already there
 * is kept, and so is a local recipe of the same `id` under another file name (two local files with one
 * id would let the directory order, not the operator, pick the tariff). Returns the files copied.
 */
function copyBundledToLocal({ bundledDir = BUNDLED_DIR, localDir }) {
  const bundled = fs.readdirSync(bundledDir).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  fs.mkdirSync(localDir, { recursive: true });
  const localIds = new Set(fs.readdirSync(localDir)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .map((f) => idOf(path.join(localDir, f))));
  const copied = [];
  for (const file of bundled) {
    const from = path.join(bundledDir, file);
    if (localIds.has(idOf(from))) continue;
    try {
      fs.copyFileSync(from, path.join(localDir, file), fs.constants.COPYFILE_EXCL);
      copied.push(file);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  return copied;
}

module.exports = { resolveLocalDir, copyBundledToLocal, BUNDLED_DIR };
