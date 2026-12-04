/**
 * QuickTile — a 1:1 tile of the home (§6.4): lichen line icon, label, ↗ when it leaves the app. A tile that
 * cannot act yet (the gate before Sowel's key) is drawn but not a button, with its reason.
 *
 * specs/guest-app/guest-app-feedback-4-14.md rules 6-9 — `locked`: the module opens later; the icon is dimmed, a small padlock sits top right and a tap
 * still answers (`onClick` shows the server's « disponible … dès … »). `isNew`: it opened today and was not tapped yet; a « Nouveau » pill and an ocre border.
 *
 * Props: `icon`, `label`, `external`, `disabled` (not yet known), `disabledReason`, `locked`, `isNew`, `onClick`, and the DOM props
 * of a repeat in the endless row (`aria-hidden`, `tabIndex`, see TileCarousel), passed through.
 */
import Icon from './Icon';
import { useT } from '../i18n';

export default function QuickTile({
  icon, label, external = false, disabled = false, disabledReason, locked = false, isNew = false, onClick, ...rest
}) {
  const t = useT();
  if (locked) {
    return (
      <button type="button" className="tile locked" aria-disabled="true" aria-label={`${label} · ${t('tile.locked')}`} onClick={onClick} {...rest}>
        <Icon name={icon} />
        {label}
        <Icon name="lock" className="lk" />
      </button>
    );
  }
  if (disabled || disabledReason) {
    return <div className="tile" aria-disabled="true" {...rest}><Icon name={icon} />{label}{disabledReason ? <small>{disabledReason}</small> : null}</div>;
  }
  return (
    <button type="button" className={`tile${isNew ? ' new' : ''}`} onClick={onClick} {...rest}>
      <Icon name={icon} />
      {label}
      {isNew ? <span className="badge">{t('tile.new')}</span> : (external ? <Icon name="ext" className="ext" /> : null)}
    </button>
  );
}
