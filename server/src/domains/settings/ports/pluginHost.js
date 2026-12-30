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
 *   dispatch(name, payload)                 awaits every handler of a plugin event (`plugins/sdk/eventBus.js`)
 *   editorTokens()                          the variables and conditions the live plugins add to the template editor (`plugins/sdk/eventBus.js`)
 *   financeActivity.list(window)            the activity cards of the live plugins in the finance dashboard (`plugins/hostSupport/pluginFinanceActivity.js`)
 *   clientPurchases(args) / clientMerge(args)   the live plugins' purchase lines of a client and their move to a kept client (`plugins/hostSupport/pluginClientLinks.js`)
 *   dayEvents(window)                       the live plugins' planning events (`plugins/sdk/coreServices.js`)
 *   optionPurchases(window)                 the option lines the live plugins' sessions hold (`plugins/sdk/coreServices.js`)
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
const dispatch = (name, payload) => (parts.dispatch ? parts.dispatch(name, payload) : Promise.resolve());
const editorTokens = () => (parts.editorTokens ? parts.editorTokens() : { variables: [], conditions: [] });
const financeActivity = { list: (window) => (parts.financeActivityList ? parts.financeActivityList(window) : []) };
const clientPurchases = (args) => (parts.clientPurchases ? parts.clientPurchases(args) : { entries: [], incomplete: false });
const clientMerge = (args) => (parts.clientMerge ? parts.clientMerge(args) : {});
const dayEvents = (window) => (parts.dayEvents ? parts.dayEvents(window) : []);
const optionPurchases = (window) => (parts.optionPurchases ? parts.optionPurchases(window) : []);
const resourceHolds = (query) => (parts.resourceHolds ? parts.resourceHolds(query) : []);
const pluginViews = () => (parts.pluginViews ? parts.pluginViews() : []);

module.exports = { wire, registry, emit, dispatch, editorTokens, financeActivity, clientPurchases, clientMerge, emailContext, dayEvents, optionPurchases, resourceHolds, pluginViews };
