// The « Pratique » page loads on demand: it stays out of the first load's budget (specs/guest-app/guest-app-local-amenities.md §4.2).
// It is warmed at idle once the lodging shows the module (rule 9). Its map chunk lives in pages/placesMapChunk.js, imported by the page
// only: declared here, it would sit in the entry chunk and make Leaflet count as first load.
import { lazyChunk } from './utils/lazyChunk';

export const placesPageChunk = lazyChunk(() => import('./pages/PlacesPage'));
