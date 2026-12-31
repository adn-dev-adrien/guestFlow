// Top-level entries of the side menu that plugin modules add (slot `nav.items`, specs/plugins/plugins-phase-1-sdk.md
// rule 13): `{ path, label, Icon, after }`, drawn right after the core entry whose path is `after` (else after
// « Planning », the start of the day-to-day group). Each is visible through `canSeeRoute`, like every page — its
// plugin active, its roles allowed. The slot `calendar.menu` (« Ressources ») has no submenu any more: its entries
// are drawn right after « Planning » (specs/planning/planning-two-views.md rule 2). An entry with `topBar: true` is an
// icon of the top bar instead, never both (specs/planning/shell-and-home-day-first.md rule 27).
import React from 'react';
import EventIcon from '@mui/icons-material/Event';
import PLUGIN_MODULES from '../plugins';

const ENTRIES = PLUGIN_MODULES.flatMap((mod) => [
  ...((mod.contributes && mod.contributes['calendar.menu']) || []).map((entry) => ({ Icon: EventIcon, after: '/planning', ...entry })),
  ...((mod.contributes && mod.contributes['nav.items']) || []),
].map((entry) => ({ ...entry, pluginId: mod.id })));

export const NAV_ENTRIES = ENTRIES.filter((entry) => !entry.topBar);
export const TOP_BAR_ENTRIES = ENTRIES.filter((entry) => entry.topBar);

/** The core items with the plugin entries placed after their anchor. */
export function withPluginEntries(coreItems, entries = NAV_ENTRIES) {
  const out = [];
  const placed = new Set();
  coreItems.forEach((item) => {
    out.push(item);
    entries.filter((e) => e.after === item.path).forEach((e) => {
      out.push({ label: e.label, path: e.path, icon: e.Icon ? React.createElement(e.Icon) : null });
      placed.add(e.path);
    });
  });
  const rest = entries.filter((e) => !placed.has(e.path));
  const anchor = out.findIndex((item) => item.path === '/planning');
  out.splice(anchor < 0 ? out.length : anchor + 1, 0, ...rest.map((e) => ({ label: e.label, path: e.path, icon: e.Icon ? React.createElement(e.Icon) : null })));
  return out;
}
