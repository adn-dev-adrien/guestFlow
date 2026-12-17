// specs/plugins/plugin-removal-resilience.md rule 11 — this plugin's part of the removal matrix's seed.
module.exports = { seed: null, reason: 'it only reads core payments and keeps its own invoice table, which goes with the plugin' };
