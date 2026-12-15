/**
 * PluginHost — what the domains below the plugin host ask of it (specs/tech/architecture-boundaries.md rules 2, 3).
 *
 * The plugin host sits above every domain, so a domain cannot import it. The host wires itself here when its modules
 * load (`wire`), and the domains call the getters below. Until a part is wired the answer is the one a host with no plugin
 * registered gives: an empty registry, no day events, no event handler.
 *
 *   registry.all() / get(id) / isLive(id)   the plugin registry (`plugins/sdk/registry.js`)
 *   emit(name, payload)                     the plugin event bus (`plugins/sdk/eventBus.js`)
 *   emailContext(reservationId)             the live plugins' e-mail tokens and flags of a stay (`plugins/sdk/eventBus.js`)
 *   dayEvents(window)                       the live plugins' planning events (`plugins/sdk/coreServices.js`)
 *   resourceHolds(query)                    the live plugins' holds of a resource (`plugins/sdk/coreServices.js`, wired by `db/bootstrap.js`)
 *   pluginViews()                           the Plugins page's views of every plugin (`plugins/hostSupport/pluginsController.js`)
 */
const parts = {};

function wire(impl) {
  Object.assign(parts, impl);
}

const registry = {
  all: () => (parts.registry ? parts.registry.all() : []),
  get: (id) => (parts.registry ? parts.registry.get(id) : undefined),
  isLive: (id) => (parts.registry ? parts.registry.isLive(id) : false),
};

const emit = (name, payload) => (parts.emit ? parts.emit(name, payload) : undefined);
const emailContext = (reservationId) => (parts.emailContext ? parts.emailContext(reservationId) : { tokens: {}, flags: {} });
const dayEvents = (window) => (parts.dayEvents ? parts.dayEvents(window) : []);
const resourceHolds = (query) => (parts.resourceHolds ? parts.resourceHolds(query) : []);
const pluginViews = () => (parts.pluginViews ? parts.pluginViews() : []);

module.exports = { wire, registry, emit, emailContext, dayEvents, resourceHolds, pluginViews };
