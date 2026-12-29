#!/usr/bin/env node
/**
 * Refuses a release staging tree where a plugin of the catalogue has no manifest
 * (specs/plugins/plugin-repositories.md rule 12b): production would drop it with a mere log line.
 *
 * Usage: node scripts/check-release-catalogue.mjs <staging-dir>     (exit 1 and the list on a hit)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { CATALOG_ORDER } = createRequire(import.meta.url)(path.join(ROOT, 'server', 'src', 'domains', 'settings', 'utils', 'pluginCatalogue.js'));

const staged = process.argv[2];
if (!staged) { console.error('usage: check-release-catalogue.mjs <staging-dir>'); process.exit(2); }
const missing = CATALOG_ORDER.filter((id) => !fs.existsSync(path.join(staged, 'server', 'src', 'plugins', id, 'manifest.json')));
if (missing.length) {
  console.error(`✗ plugins of the catalogue with no manifest in the release tree: ${missing.join(', ')} (run node scripts/fetch-plugins.mjs).`);
  process.exit(1);
}
