/**
 * ProductSheet — an article opened (§6.4): large photo, category, title, description, the server's price,
 * the stepper bounded by `maxQuantity` and the stock left (rule 37quater), and the primary button carrying
 * the server's total for that quantity. Pre-arrival: read only, « Disponible pendant votre séjour ».
 * An article with a `count` (bath linen, bathrobe — bathrobe-stay-option rules 6-7) opens on the server's default
 * count, bounded by its minimum and maximum, and the quantity IS that count.
 *
 * Props: `item`, `category`, `readOnly`, `inCart` (the quantity the cart already holds), `open`, `onClose`,
 *        `onAdd(quantity)`.
 */
import { useEffect, useState } from 'react';
import BottomSheet from './BottomSheet';
import Photo from './Photo';
import QuantityStepper from './QuantityStepper';
import Banner from './Banner';
import StatusChip from './StatusChip';
import { PriceLine, orderable, soldOut } from './ProductCard';
import { useLineQuote } from '../hooks/useLineQuote';
import { useT } from '../i18n';

export function maxFor(item) {
  const bound = item.count ? item.count.max : item.maxQuantity;
  const left = item.stock && typeof item.stock.left === 'number' ? item.stock.left : Infinity;
  const included = typeof item.includedLeft === 'number' ? item.includedLeft : Infinity;
  return Math.max(0, Math.min(bound || 1, left, included));
}

export default function ProductSheet({ item, category, readOnly, closedReason = '', inCart = 0, open, onClose, onAdd }) {
  const t = useT();
  const count = item ? item.count : null;
  const [quantity, setQuantity] = useState(1);
  const can = item && !readOnly && orderable(item);
  // M10 — what the cart already holds counts against the item's bound; a counted article is one line, whose count is replaced.
  const max = item ? (count ? maxFor(item) : Math.max(0, maxFor(item) - inCart)) : 1;
  const opening = count ? Math.max(count.min, Math.min(inCart || count.default, max)) : 1;
  useEffect(() => { if (open) setQuantity(opening); }, [open, item && item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const { quote, loading } = useLineQuote(item && can ? { kind: item.kind, id: item.id, quantity } : null, open && can);
  if (!item) return null;
  return (
    <BottomSheet open={open} onClose={onClose} labelledBy="product-title">
      <Photo src={item.imageUrl} style={{ height: 180, borderRadius: 4 }} imgSizes="(min-width: 900px) 520px, 100vw" />
      {category ? <p className="eb">{category}</p> : null}
      <h3 id="product-title">{item.title}</h3>
      {item.shortDescription ? <p>{item.shortDescription}</p> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {orderable(item) ? <PriceLine item={item} /> : <StatusChip tone="mut">{soldOut(item) ? t('shop.soldOut') : item.unavailableReason}</StatusChip>}
        {can ? <QuantityStepper value={quantity} min={count ? count.min : 1} max={max} onChange={setQuantity} label={item.title} /> : null}
      </div>
      {can && count ? <p className="hint">{t(count.kind === 'bathrobes' ? 'shop.countBathrobes' : 'shop.countPersons')}</p> : null}
      {can && item.stock && item.stock.leftLabel ? <div className="stock"><StatusChip tone="warn">{item.stock.leftLabel}</StatusChip></div> : null}
      {can && !count && quantity >= max && maxFor(item) === item.maxQuantity ? <p className="hint">{t('shop.maxReached', { n: item.maxQuantity })}</p> : null}
      {item.needsStaff ? <p className="hint">{item.leadMinutes ? t('shop.staffLead', { n: item.leadMinutes }) : t('shop.staff')}</p> : null}
      {readOnly ? <Banner tone="mut">{closedReason || t('cart.preArrival')}</Banner> : null}
      {can ? (
        <button type="button" className="btn block" disabled={max < 1} onClick={() => onAdd(quantity)} aria-busy={loading}>
          {quote ? t('shop.addTotal', { total: quote.totalLabel }) : t('shop.add')}
        </button>
      ) : null}
    </BottomSheet>
  );
}
