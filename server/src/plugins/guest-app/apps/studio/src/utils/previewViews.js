/**
 * The phone preview's views, built from what the studio already holds (rule 49). Pure: the editor's state in, the
 * preview's props out; every label and price is the server's.
 */
import {
  BATH_MODULES, BATH_TILES, MODULES, NOT_A_TILE,
} from '../constants/studio';
import { thumbOf } from '../components/MediaDialog';

const heroOf = (media, heroMediaId) => {
  const m = media.find((x) => x.id === heroMediaId);
  return m ? (m.sizes && (m.sizes[800] || m.sizes['800'])) || m.url : null;
};

/** Home: the modules switched on, in their order (tiles never include `orders`, rule 11bis). */
export function homeView({ lodgingName, modules, heroMediaId, media = [], settings, lang }) {
  const on = modules.filter((m) => m.on);
  return {
    view: 'home',
    lodgingName,
    appName: settings && settings.appName,
    soliomapEmbed: Boolean(settings && settings.soliomapEmbed),
    heroUrl: heroOf(media, heroMediaId),
    modules: on.map((m) => m.key),
    tiles: on.filter((m) => !NOT_A_TILE.includes(m.key)).map((m) => ({ key: m.key, label: MODULES[m.key].label[lang] || MODULES[m.key].label.fr })),
  };
}

/** « Domotique » (specs/guest-app/guest-app-home-automation.md rule 16): the server's preview payload under the lodging's photo. */
export function smartHomeView({ lodgingName, heroMediaId, media = [], data }) {
  return {
    view: 'smartHome', lodgingName, heroUrl: heroOf(media, heroMediaId), data,
  };
}

/** A booklet page, as the server's draft preview resolved it. */
export function pageView({ lodgingName, page, nextTitle, modules }) {
  return {
    view: 'page', lodgingName, page, nextTitle, modules,
  };
}

/** The shop: the articles sold here, grouped by their GuestFlow category in the order they come. */
export function shopView({ lodgingName, items, media = [], modules, lang }) {
  const sold = items.filter((i) => i.sold);
  const groups = new Map();
  sold.forEach((item) => {
    const name = item.category || (lang === 'en' ? 'Others' : 'Autres');
    if (!groups.has(name)) groups.set(name, []);
    const photo = media.find((m) => m.id === item.mediaId);
    groups.get(name).push({
      kind: item.kind,
      id: item.id,
      title: item.title,
      priceLabel: item.price === 0 ? (lang === 'en' ? 'Included' : 'Inclus') : item.priceLabel,
      priceUnitLabel: item.price === 0 ? null : item.priceUnitLabel,
      included: item.price === 0,
      imageUrl: thumbOf(photo),
      needsStaff: item.needsStaff,
      ...(item.stock && item.stock.tracked && item.stock.out ? { stock: { soldOut: true, left: 0, leftLabel: null } } : {}),
      ...(item.stock && item.stock.soldOut ? { stock: { soldOut: true, left: 0, leftLabel: null } } : {}),
    });
  });
  return {
    view: 'shop', lodgingName, modules, categories: [...groups.entries()].map(([name, list]) => ({ name, items: list })),
  };
}

/**
 * « Mon bain » home (specs/guest-app/guest-app-studio-bath-as-lodging.md rule 4): the hero, « Ma séance » on a sample session, and the tiles
 * switched on in their order — only the gate, the shop, the booklet and the contacts make a tile, as the guest's own home.
 */
export function sessionHomeView({
  name, modules, heroMediaId, media = [], settings, lang,
}) {
  const on = modules.filter((m) => m.on);
  const en = lang === 'en';
  return {
    view: 'sessionHome',
    lodgingName: name,
    appName: settings && settings.appName,
    heroUrl: heroOf(media, heroMediaId),
    modules: on.map((m) => m.key),
    tiles: on.filter((m) => BATH_TILES.includes(m.key)).map((m) => ({ key: m.key, label: BATH_MODULES[m.key].label[lang] || BATH_MODULES[m.key].label.fr })),
    session: {
      resourceName: name,
      dayLabel: en ? 'Sat 13 Dec' : 'sam. 13 déc.',
      timeLabel: '19:00–21:00',
      people: 4,
      state: 'upcoming',
      stateLabel: en ? 'Upcoming' : 'À venir',
      countdown: { label: en ? 'In 2 h 15' : 'Dans 2 h 15', seconds: 8100 },
    },
  };
}
