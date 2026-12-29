/**
 * PhotoViewer — photos full screen, swiped sideways, or turned with the arrow keys and, for a mouse, two buttons (specs/guest-app/guest-app-estate-map.md rule 9). MUI's Modal brings the focus
 * trap, Escape and the return of the focus to the photo that was touched.
 *
 * Props: `items` ([{ image, title?, line?, text? }]), `start` (index shown first), `onClose()`.
 */
import { useCallback, useRef } from 'react';
import Modal from '@mui/material/Modal';
import Icon from './Icon';
import { srcSetOf } from './Photo';
import { useT } from '../i18n';

export default function PhotoViewer({ items, start = 0, onClose }) {
  const t = useT();
  const box = useRef(null);
  const strip = useCallback((el) => { box.current = el; if (el) el.scrollLeft = start * el.clientWidth; }, [start]);
  const turn = (by) => {
    const el = box.current;
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: (Math.round(el.scrollLeft / el.clientWidth) + by) * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  };
  const onKeyDown = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    turn(by);
  };
  return (
    <Modal open onClose={onClose} hideBackdrop container={() => document.querySelector('.app') || document.body}>
      <div className="viewer" role="dialog" aria-modal="true" aria-label={t('viewer.label')} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="viewer-strip" ref={strip} tabIndex={0}>
          {items.map((item, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <figure key={i}>
              {item.image ? <img src={item.image.url} srcSet={srcSetOf(item.image.sizes)} sizes="100vw" alt={item.image.alt || item.title || ''} /> : null}
              {item.title || item.line || item.text ? (
                <figcaption>
                  {item.title ? <b>{item.title}</b> : null}
                  {item.line ? <span>{item.line}</span> : null}
                  {item.text ? <p>{item.text}</p> : null}
                </figcaption>
              ) : null}
            </figure>
          ))}
        </div>
        {items.length > 1 ? (
          <>
            <button type="button" className="viewer-step prev" aria-label={t('viewer.previous')} onClick={() => turn(-1)}><Icon name="chev" /></button>
            <button type="button" className="viewer-step next" aria-label={t('viewer.next')} onClick={() => turn(1)}><Icon name="chev" /></button>
          </>
        ) : null}
        <button type="button" className="x viewer-close" aria-label={t('common.close')} onClick={onClose}><Icon name="x" /></button>
      </div>
    </Modal>
  );
}
