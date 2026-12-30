import { lazyChunk } from '../utils/lazyChunk';

export const estateMapChunk = lazyChunk(() => import('../components/EstateMap'));
