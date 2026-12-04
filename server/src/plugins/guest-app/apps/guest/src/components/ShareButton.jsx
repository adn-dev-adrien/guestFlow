/**
 * ShareButton — the header's share icon (specs/sas/arrival-sas-rework.md rules 15-16): the three circles linked by lines. Where the device has
 * `navigator.share` (phone, tablet) a tap opens the system share sheet with the stay link and a short text; elsewhere it opens a sheet with the
 * link, « Copier le lien » and one line about passing it on. Generic: any page with something to hand over can use it.
 *
 * Props: `url` (the link to share), `text` (the short message), `title`.
 */
import { useState } from 'react';
import BottomSheet from './BottomSheet';
import { copyText } from '../utils/format';
import { useToast } from './Toast';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  );
}

export default function ShareButton({ url, text, title }) {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  if (!url) return null;
  const tap = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // A dismissed share sheet rejects with AbortError: nothing to say.
      }
      return;
    }
    setOpen(true);
  };
  const copy = async () => {
    if (await copyText(url)) toast(t('common.copied'));
  };
  return (
    <>
      <button type="button" className="share" aria-label={t('share.label')} onClick={tap}><ShareGlyph /></button>
      {/* The icon sits in the photo's header, its own stacking context: the sheet is drawn at the shell's level, above the tab bar. */}
      {createPortal(
        <BottomSheet open={open} onClose={() => setOpen(false)} label={t('share.label')}>
          <h3>{t('share.title')}</h3>
          <p className="sharelink">{url}</p>
          <button type="button" className="btn block" onClick={copy}>{t('share.copy')}</button>
          <p className="hint">{t('share.hint')}</p>
        </BottomSheet>,
        (typeof document !== 'undefined' && document.querySelector('.shell')) || document.body,
      )}
    </>
  );
}
