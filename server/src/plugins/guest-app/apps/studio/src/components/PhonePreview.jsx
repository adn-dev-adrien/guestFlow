/**
 * PhonePreview — the phone frame of the studio (specs/guest-app/guest-app-studio-subject-interface.md rules 18-19, 23): the guest app's real components, drawn in an
 * iframe (`preview.html`) so the guest app's styles never reach the studio. GuestFlow answers the preview *model* of the draft; this frame posts it, with the Studio
 * build's id — a frame from another build reloads itself before drawing (rule 23). Nothing is computed here. The bed plan alone is laid out at a real phone's width and
 * scaled into the frame (guest-app-party-and-beds rule 39).
 *
 * Props:
 *   model    the preview model of the screen (`{ kind: 'home'|'page'|'shop'|'smartHome'|'bedPlan', … }`), or null while none has come
 *   title    string — « Aperçu · La Granja »
 *   lang / onLang  the preview's language, FR / EN
 *   frozen   a refused draft keeps the last good model: « Aperçu figé : corriger les champs signalés » (rule 19)
 *   offline  the last request failed (network): « Aperçu hors ligne »
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, IconButton, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import StatusBadge from '@guestflow/components/StatusBadge';

export const MESSAGE_SOURCE = 'guestflow-studio';
export const FROZEN_LABEL = 'Aperçu figé : corriger les champs signalés';
export const OFFLINE_LABEL = 'Aperçu hors ligne';
/* global __STUDIO_BUILD_ID__ */
export const BUILD_ID = typeof __STUDIO_BUILD_ID__ === 'string' ? __STUDIO_BUILD_ID__ : 'dev';
// The build in the address: a preview.html cached under another build is never reused for this one.
const FRAME_URL = `${import.meta.env.BASE_URL}preview.html?build=${BUILD_ID}`;
// The frame's screen is 280 × 600; a real phone is 390 wide.
const SCALE = 280 / 390;
const REAL_PHONE = {
  width: 390, height: `${600 / SCALE}px`, transform: `scale(${SCALE})`, transformOrigin: 'top left',
};

export default function PhonePreview({
  model, title, lang, onLang, frozen = false, offline = false,
}) {
  const frame = useRef(null);
  // A counter, not a flag: a frame that reloads itself (another build, rule 23) says « ready » again and must be sent the model again.
  const [ready, setReady] = useState(0);
  const [night, setNight] = useState(false);

  const post = useCallback(() => {
    const target = frame.current && frame.current.contentWindow;
    if (!target || !model) return;
    target.postMessage({
      source: MESSAGE_SOURCE, build: BUILD_ID, model, lang, night,
    }, window.location.origin);
  }, [model, lang, night]);

  useEffect(() => {
    const receive = (event) => {
      if (event.origin === window.location.origin && event.data && event.data.source === MESSAGE_SOURCE && event.data.ready) setReady((n) => n + 1);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => { if (ready) post(); }, [ready, post]);

  return (
    <Box component="aside" aria-label={title} sx={{ display: 'grid', gap: 1.5, justifyItems: 'center', alignContent: 'start' }}>
      {frozen ? <StatusBadge status="error" label={FROZEN_LABEL} wrap /> : null}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, width: '100%', maxWidth: 320 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.secondary' }}>{title}</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Tooltip title={night ? 'Voir de jour' : 'Voir de nuit'}>
            <IconButton size="small" onClick={() => setNight((n) => !n)} aria-label={night ? 'Voir l’aperçu de jour' : 'Voir l’aperçu de nuit'} sx={{ width: 44, height: 44 }}>
              {night ? <LightModeOutlinedIcon fontSize="small" /> : <DarkModeOutlinedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          <ToggleButtonGroup size="small" exclusive value={lang} onChange={(e, next) => next && onLang(next)} aria-label="Langue de l’aperçu">
            <ToggleButton value="fr" aria-label="Aperçu en français" sx={{ minWidth: 44, minHeight: 36 }}>FR</ToggleButton>
            <ToggleButton value="en" aria-label="Aperçu en anglais" sx={{ minWidth: 44, minHeight: 36 }}>EN</ToggleButton>
          </ToggleButtonGroup>
        </Box>
      </Box>
      <Box
        sx={{
          width: 300, height: 620, p: '10px', borderRadius: '44px', bgcolor: '#1b1f1a', boxShadow: '0 18px 40px rgba(22,28,22,.22)', flexShrink: 0,
        }}
      >
        <Box sx={{ width: '100%', height: '100%', borderRadius: '34px', overflow: 'hidden', isolation: 'isolate' }}>
          <Box
            component="iframe"
            ref={frame}
            src={FRAME_URL}
            title={`${title} — téléphone`}
            sx={{
              border: 0, display: 'block', bgcolor: '#F5F0E6', ...(model && model.kind === 'bedPlan' ? REAL_PHONE : { width: '100%', height: '100%', borderRadius: '34px' }),
            }}
          />
        </Box>
      </Box>
      {model && model.caption ? <Typography variant="caption" sx={{ color: 'text.secondary', textAlign: 'center', maxWidth: 300 }}>{model.caption}</Typography> : null}
      {offline ? <Typography variant="caption" role="status" sx={{ color: 'text.secondary', textAlign: 'center', maxWidth: 300 }}>{OFFLINE_LABEL}</Typography> : null}
    </Box>
  );
}
