/**
 * The « Offres » submenu (specs/plugins/offers-menu.md): the commercial tools — gift vouchers, promo codes, any later
 * one — that plugin modules contribute to the slot `offers.menu`, ranked by `order`. The core holds no entry of its
 * own; the group exists only while at least one entry is visible.
 *
 * Entry: { key, path, label, order }. Each is visible through `canSeeRoute`, like every page.
 */
import PLUGIN_MODULES from '../plugins';

/** The parent row has no page: it only folds and unfolds its entries (not a route, so never a link). */
export const OFFERS_PATH = '/offres';

export function offersMenu(modules = PLUGIN_MODULES) {
  return modules
    .flatMap((mod) => ((mod.contributes && mod.contributes['offers.menu']) || []).map((entry) => ({ ...entry, pluginId: mod.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export const OFFERS_MENU = offersMenu();

/** True when the current page is an entry's page or any page below it (`/bons-cadeaux/campagnes/3`, not `/bons-cadeaux-x`). */
export function isOffersPath(pathname, entries = OFFERS_MENU) {
  return entries.some((entry) => pathname === entry.path || pathname.startsWith(`${entry.path}/`));
}
