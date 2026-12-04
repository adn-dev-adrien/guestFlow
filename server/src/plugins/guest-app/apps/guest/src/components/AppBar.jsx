/**
 * AppBar — the top of every screen but the home: back, the page title (Marcellus, uppercase), one action.
 * The guest app's own pattern, not GuestFlow's PageActionBar (§6.6, accepted exception).
 *
 * Props: `title`, `back` (the screen's parent path, or a function), `action` (node).
 *
 * specs/guest-app/guest-app-feedback-4-14.md rules 10-11 — every screen but the home has the arrow; it returns to the previous screen of the app when there
 * is one, and goes to `back` (the parent: the home for a tab root) when the screen was opened directly.
 */
import { useNavigate } from 'react-router';
import Icon from './Icon';
import { hasPreviousScreen } from '../hooks/useInAppHistory';
import { useT } from '../i18n';

export default function AppBar({ title, back, action }) {
  const navigate = useNavigate();
  const t = useT();
  const goBack = () => {
    if (typeof back === 'function') back();
    else if (hasPreviousScreen()) navigate(-1);
    else navigate(back);
  };
  return (
    <header className="appbar">
      {back ? <button type="button" className="back" aria-label={t('common.back')} onClick={goBack}><Icon name="back" /></button> : null}
      <div className="ttl"><h1>{title}</h1></div>
      {action || null}
    </header>
  );
}
