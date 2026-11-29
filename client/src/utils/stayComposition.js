/**
 * The stay composition a plugin draws on the fiche (specs/reservations/domain-privatization.md §4.3).
 *
 * A plugin that composes a stay (the domain privatization) keeps its draft in the fiche's `pluginDrafts`,
 * by plugin id. The draft IS the wire value the core sends back — `stayComposition: { plugin, … }` — so
 * the page never reads inside it: it only forwards it to every quote and save body, and shows what the
 * server's quote says about it. Pure: no React, no fetching.
 *
 *   stayCompositionOf(pluginDrafts)   the draft that names its plugin (`plugin`), or null
 *   draftsFromBlocks(pluginBlocks)    the drafts a loaded fiche starts from: a plugin block that carries a
 *                                     `stayComposition` hands it over as that plugin's draft
 */
export function stayCompositionOf(pluginDrafts) {
  const found = Object.values(pluginDrafts || {}).find((draft) => draft && typeof draft.plugin === 'string' && draft.plugin);
  return found || null;
}

export function draftsFromBlocks(pluginBlocks) {
  const drafts = {};
  Object.entries(pluginBlocks || {}).forEach(([pluginId, block]) => {
    if (block && block.stayComposition && typeof block.stayComposition === 'object') drafts[pluginId] = block.stayComposition;
  });
  return drafts;
}
