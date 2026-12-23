/**
 * BabyBedOfferCard — the home's « Pour bébé » card (specs/guest-app/guest-app-baby-bed-offer.md rules 3-4, 6-7, §6): the server's sentence and unit price, a stepper when more than one
 * cot can be booked, one button carrying the server's total for the chosen count. Every word, ceiling and total is the server's (`/me` → `babyBedOffer`).
 * Once booked, the card gives way to the confirmation (the amount said once) for the rest of the page. A stock that moved says so in place of the button and the card stays;
 * an offer the server closed ends with a reload of the home.
 *
 * Props: `offer` (`/me.babyBedOffer`: eyebrow, text, unitPriceLabel, max, totals `[{ count, label }]`), `confirmation` (the server's sentence once booked, else null),
 * `onBook(count)` (async, resolves when the cots are booked, throws the `ApiError` of a refusal), `onClosed` (the home is read again).
 */
import { useEffect, useState } from 'react';
import ErrorAlert from './ErrorAlert';
import Icon from './Icon';
import QuantityStepper from './QuantityStepper';
import { useT } from '../i18n';

export default function BabyBedOfferCard({
  offer, confirmation = null, onBook, onClosed = () => {},
}) {
  const t = useT();
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [left, setLeft] = useState(null);

  const ceiling = left === null ? (offer ? offer.max : 0) : Math.min(left, offer ? offer.max : 0);
  useEffect(() => { setCount((n) => Math.max(1, Math.min(n, ceiling || 1))); }, [ceiling]);

  if (confirmation) {
    return (
      <section className="babycard" aria-label={offer ? offer.eyebrow : undefined}>
        <p className="sent" role="status"><Icon name="check" /><span>{confirmation}</span></p>
      </section>
    );
  }
  if (!offer) return null;

  const total = offer.totals.find((entry) => entry.count === count) || offer.totals[0];
  const book = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      await onBook(count);
    } catch (err) {
      if (err.code === 'COTS_UNAVAILABLE') {
        setRefusal(err);
        setLeft(err.details && Number.isInteger(err.details.left) ? err.details.left : 0);
      } else if (err.code === 'OFFER_CLOSED') await Promise.resolve(onClosed()).catch(() => {});
      else setRefusal(err);
    }
    setBusy(false);
  };

  return (
    <section className="babycard" aria-label={offer.eyebrow}>
      <em className="eb">{offer.eyebrow}</em>
      <p className="txt">{offer.text}</p>
      <p className="unit">{offer.unitPriceLabel}</p>
      {refusal ? <ErrorAlert error={refusal} /> : null}
      {ceiling > 0 ? (
        <div className="acts">
          {ceiling > 1 ? <QuantityStepper value={count} min={1} max={ceiling} onChange={setCount} label={t('babyBed.count')} /> : null}
          <button type="button" className="btn" disabled={busy} onClick={book}>{total.label}</button>
        </div>
      ) : null}
    </section>
  );
}
