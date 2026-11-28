import { lazyChunk } from '../utils/lazyChunk';

export const placesMapChunk = lazyChunk(() => import('../components/PlacesMap'));
