/**
 * DemoBar — the thin bar of a demo session (specs/guest-app/guest-app-demo-mode.md rules 16, 18, 24): « Démo · La Granja · Pendant le séjour »,
 * under the top of every screen, never scrolling away. A tap opens a bottom sheet with the lodging (one row per lodging the app shows), under a second
 * heading « Bain hors séjour » one row per « Mon bain » space, and the moment of the fictitious stay or session (« Avant / Pendant / Après la séance » when a space
 * is shown); a choice applies at once, empties the cart and closes the sheet. The server holds the demo: this is only the remote control.
 *
 * Props: `demo` (`/me`'s `demo`: `{ moment, lodgings: [{ propertyId, name }], bathSpaces?: [{ resourceId, name }], target?: { kind, id } }`), `lodging` (`/me`'s `lodging`: the one shown).
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import BottomSheet from './BottomSheet';
import Icon from './Icon';
import ErrorAlert from './ErrorAlert';
import { useCart } from '../hooks/useCart';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';

export const MOMENTS = Object.freeze(['preArrival', 'stay', 'ended']);

function Choice({ checked, onSelect, disabled, children }) {
  return (
    <button type="button" aria-pressed={checked} className="demoopt" onClick={onSelect} disabled={disabled}>
      <span>{children}</span>
      {checked ? <Icon name="check" /> : null}
    </button>
  );
}

export default function DemoBar({ demo, lodging }) {
  const t = useT();
  const navigate = useNavigate();
  const cart = useCart();
  const { switchDemo } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const spaces = demo.bathSpaces || [];
  // The server says which choice is shown; an older answer without it is a lodging.
  const target = demo.target || { kind: 'lodging', id: lodging.id };
  const onSpace = target.kind === 'session';
  const momentKey = onSpace ? 'demo.bathMoment' : 'demo.moment';
  const current = onSpace ? spaces.find((space) => space.resourceId === target.id) : demo.lodgings.find((l) => l.propertyId === target.id);
  const same = (choice) => (choice.resourceId !== undefined ? onSpace && choice.resourceId === target.id : !onSpace && choice.propertyId === target.id);

  const choose = async (choice) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await switchDemo(choice);
      if (cart) cart.clear();
      setOpen(false);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="demobar" aria-haspopup="dialog" onClick={() => { setError(null); setOpen(true); }}>
        <span className="dot" aria-hidden="true" />
        <span className="txt">
          {t('demo.label')} · <strong>{lodging.name}</strong> · {t(`${momentKey}.${demo.moment}`)}
        </span>
        <Icon name="chevDown" />
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} label={t('demo.title')}>
        <h3>{t('demo.title')}</h3>
        {error ? <ErrorAlert error={error} /> : null}
        <div role="group" aria-labelledby="demo-lodging" className="demogroup">
          <h4 id="demo-lodging" className="eb">{t('demo.lodging')}</h4>
          {demo.lodgings.map((l) => (
            <Choice key={l.propertyId} checked={same({ propertyId: l.propertyId })} disabled={busy} onSelect={() => choose({ propertyId: l.propertyId, moment: demo.moment })}>
              {l.name}
            </Choice>
          ))}
        </div>
        {spaces.length ? (
          <div role="group" aria-labelledby="demo-bath" className="demogroup">
            <h4 id="demo-bath" className="eb">{t('demo.bathTitle')}</h4>
            {spaces.map((space) => (
              <Choice key={space.resourceId} checked={same({ resourceId: space.resourceId })} disabled={busy} onSelect={() => choose({ resourceId: space.resourceId, moment: demo.moment })}>
                {space.name}
              </Choice>
            ))}
          </div>
        ) : null}
        <div role="group" aria-labelledby="demo-moment" className="demogroup">
          <h4 id="demo-moment" className="eb">{t('demo.momentTitle')}</h4>
          {MOMENTS.map((moment) => (
            <Choice
              key={moment}
              checked={demo.moment === moment}
              disabled={busy || !current}
              onSelect={() => choose(onSpace ? { resourceId: current.resourceId, moment } : { propertyId: current.propertyId, moment })}
            >
              {t(`${momentKey}.${moment}`)}
            </Choice>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}
