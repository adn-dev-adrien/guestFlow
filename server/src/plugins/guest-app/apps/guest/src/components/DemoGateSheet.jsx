/**
 * DemoGateSheet — the fictitious gate of a demo session (specs/guest-app/guest-app-demo-mode.md rules 12, 31): a bottom sheet with the keypad code the server sent and the line saying no
 * gate is opened. The stay's home and the home of « Mon bain » both open it from their gate tile; the key is never read.
 *
 * Props: `open`, `onClose`, `label` (the tile's label, also the sheet's title), `code` (the keypad code of the gate state).
 */
import BottomSheet from './BottomSheet';
import { useT } from '../i18n';

export default function DemoGateSheet({ open, onClose, label, code }) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} label={label}>
      <h3>{label}</h3>
      <p>{t('demo.gateIntro')}</p>
      <p>{t('demo.gateCode')}</p>
      <div className="keypad" aria-label={t('demo.gateCode')}>{code}</div>
      <p className="demoline">{t('demo.gateNote')}</p>
    </BottomSheet>
  );
}
