/**
 * The screens before any session (rules 1, 11quater, 22): « Ce code n'est pas reconnu » with the way to find
 * one's stay, and « Application indisponible » while the plugin is off.
 */
import { useNavigate } from 'react-router';
import Icon from '../components/Icon';
import ErrorAlert from '../components/ErrorAlert';
import { useT } from '../i18n';

/** `link`: a stay link that no longer opens (regenerated, mistyped) — the guest holds no code and is not at the lodging, so no QR is asked for. */
export function UnknownCodeScreen({ link = false }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="unavail">
      <Icon name={link ? 'mail' : 'qr'} />
      <h1>{t(link ? 'unknown.linkTitle' : 'unknown.title')}</h1>
      <p>{t(link ? 'unknown.linkText' : 'unknown.text')}</p>
      <button type="button" className="btn" onClick={() => navigate('/retrouver')}>{t('unknown.find')}</button>
    </div>
  );
}

/** specs/platforms/airbnb-scheduled-messages.md rule 3 — a platform's confirmation code that no stay names yet: the mails are read again on « Réessayer ». */
export function StayPendingScreen({ onRetry }) {
  const t = useT();
  return (
    <div className="unavail">
      <Icon name="clock" />
      <h1>{t('stayPending.title')}</h1>
      <p>{t('stayPending.text')}</p>
      <button type="button" className="btn" onClick={onRetry}>{t('common.retry')}</button>
    </div>
  );
}

export function UnavailableScreen({ error = null }) {
  const t = useT();
  // Demo mode rule 4 — the demo link with no lodging in the app says so, in the server's words.
  const noLodging = error && error.code === 'NO_LODGING';
  return (
    <div className="unavail">
      <Icon name="moon" />
      <h1>{t('off.title')}</h1>
      <p>{noLodging ? error.message : t('off.text')}</p>
    </div>
  );
}

export function FailedScreen({ error, onRetry }) {
  return <div className="unavail"><div style={{ width: '100%', maxWidth: 420 }}><ErrorAlert error={error} onRetry={onRetry} /></div></div>;
}
