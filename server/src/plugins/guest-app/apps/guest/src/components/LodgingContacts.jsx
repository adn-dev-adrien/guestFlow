/**
 * LodgingContacts — the lodging's contacts as the home's « Urgences & contacts » sheet shows them (`ContactBlock` with the `tel:` links built), for
 * every place that says « appelez-nous »: the arrival hour, a bath that cannot move. Renders nothing when the lodging lists no contact.
 */
import ContactBlock from './blocks/ContactBlock';
import { useSession } from '../hooks/useSession';

export const withTel = (contact) => ({ ...contact, telUrl: contact.phone ? `tel:${String(contact.phone).replace(/[^0-9+]/g, '')}` : undefined });

export default function LodgingContacts() {
  const { lodging } = useSession();
  const contacts = ((lodging && lodging.contacts) || []).map(withTel);
  if (!contacts.length) return null;
  return <div className="contacts-inline"><ContactBlock block={{ contacts }} /></div>;
}
