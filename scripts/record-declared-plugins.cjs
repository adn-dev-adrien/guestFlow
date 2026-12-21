/**
 * Preload of the isolated pass (specs/plugins/plugin-removal-resilience.md rule 38 (c)): records which plugins a test file declares, by
 * listening to the guards it calls rather than by reading its source, so a constant, a loop variable or a guard held in a fixture counts.
 * Wrapping the module's exports leaves out `optionalPlugin` and `skipWithoutWholeCatalogue`, which call the guards from inside and declare nothing.
 */
const fs = require('node:fs');
const Module = require('node:module');

const out = process.env.GUESTFLOW_DECLARED_PLUGINS_OUT;
const file = process.argv[1] || '';
if (out && file.endsWith('.test.js')) {
  const load = Module._load;
  Module._load = function record(request, ...rest) {
    const exported = load.call(this, request, ...rest);
    if (/(?:^|\/)testing(?:\.js)?$/.test(request) && exported?.skipWithout && !exported.skipWithout.recorded) {
      ['requirePlugins', 'skipWithout', 'missingPlugins'].forEach((name) => {
        const guard = exported[name];
        exported[name] = (ids) => {
          fs.appendFileSync(out, `${JSON.stringify([file, ids])}\n`);
          return guard(ids);
        };
        exported[name].recorded = true;
      });
    }
    return exported;
  };
}
