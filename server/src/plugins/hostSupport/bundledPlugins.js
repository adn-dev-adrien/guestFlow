/**
 * BundledPlugins — the plugin modules this release ships, as the plugin host asks for them. The list sits above the host (`plugins/index.js`
 * imports every plugin folder, a composition root), so the host cannot import it: `db/bootstrap.js` wires it, lazily, and an unwired port
 * throws `PLUGIN_HOST_BUNDLED_PORT_UNWIRED`.
 *
 *   bundledModules()   every bundled plugin module, in registration order (`plugins/index.js`)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PLUGIN_HOST_BUNDLED_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  bundledModules: () => wired().bundledModules(),
};
