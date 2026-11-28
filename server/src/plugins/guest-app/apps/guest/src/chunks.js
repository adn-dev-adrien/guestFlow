// The « Pratique » page and its Leaflet map load on demand: they stay out of the first load's budget
// (specs/guest-app/guest-app-local-amenities.md §4.2). Both are warmed at idle once the lodging shows the module (rule 9).
import { lazyChunk } from './utils/lazyChunk';

export const placesPageChunk = lazyChunk(() => import('./pages/PlacesPage'));
export const placesMapChunk = lazyChunk(() => import('./components/PlacesMap'));
