/**
 * Switch — the 44 px on/off switch of the « Domotique » page (specs/guest-app/guest-app-home-automation.md rule 22): it
 * moves on the press, `busy` dims it while the house answers.
 *
 * Props: `checked`, `label` (accessible name), `busy`, `disabled`, `onPress`.
 */
export default function Switch({
  checked, label, busy = false, disabled = false, onPress,
}) {
  return (
    <button
      type="button"
      className={`sw${busy ? ' busy' : ''}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy}
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={() => { if (!busy) onPress(); }}
    >
      <span className="tr"><span className="kn" /></span>
    </button>
  );
}
