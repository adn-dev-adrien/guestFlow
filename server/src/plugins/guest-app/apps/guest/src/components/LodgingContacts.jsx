/**
 * LodgingContacts — the lodging's contacts as the home's « Urgences & contacts » sheet shows them (`ContactBlock`, the `tel:`, WhatsApp and `mailto:` links as the server sends them), for
 * every place that says « appelez-nous »: the arrival hour, a bath that cannot move. Renders nothing when the lodging lists no contact.
 */
import ContactBlock from './blocks/ContactBlock';
import { useSession } from '../hooks/useSession';

export default function LodgingContacts() {
  const { lodging } = useSession();
  const contacts = (lodging && lodging.contacts) || [];
  if (!contacts.length) return null;
  return <div className="contacts-inline"><ContactBlock block={{ contacts }} /></div>;
}
