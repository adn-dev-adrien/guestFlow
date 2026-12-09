/**
 * CallUsButton — « Nous contacter », the text button that opens `LodgingContacts`. Props: `onClick`. Renders nothing when the lodging
 * lists no contact: a button that opens nothing is a dead tap (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 22).
 */
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';

export default function CallUsButton({ onClick }) {
  const { lodging } = useSession();
  const t = useT();
  if (!lodging || !(lodging.contacts || []).length) return null;
  return <button type="button" className="btn text" onClick={onClick}>{t('arrival.callUs')}</button>;
}
