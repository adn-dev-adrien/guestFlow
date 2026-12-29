// Shared fixtures of the « Le domaine » suites (specs/guest-app/guest-app-estate-map.md). Not a test file: the payload `/estate` sends.
import { baseRoutes, LODGING, ME_STAY } from './guestFixtures';

const view = { zoom: 18.1, bearing: 15, pitch: 55 };
const photo = (name, alt = '') => ({ url: `/uploads/guest-app/${name}.webp`, sizes: { 400: `/uploads/guest-app/${name}-400.webp` }, alt });

export const SHEEP = {
  id: 5, title: 'Les brebis', teaser: 'Le troupeau, une par une', lat: 45.16, lng: 4.63, cover: photo('brebis'), locked: false, view,
  blocks: [
    { type: 'portraits', data: {}, items: [{ image: photo('p1'), name: 'Pâquerette', line: 'La curieuse', text: 'Toujours la première.' }] },
    { type: 'beforeAfter', before: photo('a'), after: photo('b'), caption: '' },
  ],
};
export const BEES = {
  id: 8, title: 'Les abeilles', teaser: 'La vie d’une ruche', lat: 45.161, lng: 4.629, cover: null, locked: false, view, blocks: [{ type: 'text', html: '<p>La ruche.</p>' }],
};
export const GOATS = {
  id: 7, title: 'Les chèvres', lat: 45.1612, lng: 4.6293, cover: photo('chevres'), locked: true, opensAt: '2099-02-12T00:00:00+01:00', // date-literal-ok: an instant the server sends
};

export const ESTATE = { center: { lat: 45.161, lng: 4.629 }, cards: [SHEEP, GOATS, BEES] };

const MODULE = { key: 'estate', label: 'Le domaine', order: 10 };

export const estateRoutes = (over = {}) => baseRoutes({
  'GET /me': { ...ME_STAY, tiles: [...ME_STAY.tiles, MODULE] },
  'GET /lodging': { ...LODGING, modules: [...LODGING.modules, MODULE] },
  'GET /estate': ESTATE,
  ...over,
});
