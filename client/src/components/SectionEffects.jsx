/**
 * SectionEffects — the head of a section: its name, one sentence of purpose, and what it stops and what keeps going
 * (specs/pricing/closures-absences-split.md rule 5). Always shown, the block is the section's explanation.
 *
 * Props:
 *   icon:        ReactNode                                the section's icon
 *   tone:        'error' | 'warning' | 'info' | 'success'
 *   title:       string
 *   lead:        string                                   one sentence of purpose
 *   stops?:      string[]                                 « Ce qui s'arrête »; omitted → only the second block, full width
 *
 * The two blocks sit side by side only when the content column gives each 240 px, whatever the viewport (rule 5).
 *   goes:        string[]                                 « Ce qui continue »
 *   goesTitle?:  string                                   the second block's title (default « Ce qui continue »)
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import HighlightOffIcon from '@mui/icons-material/HighlightOff';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined';
import SectionGlyph from './SectionGlyph';

function Block({ title, lines, Icon, color }) {
  return (
    <Box sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: '14px', p: { xs: 1.5, sm: 2 } }}>
      <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>{title}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {lines.map((line) => (
          <Box component="li" key={line} sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start', py: 0.5 }}>
            <Icon sx={{ fontSize: 18, mt: '3px', flex: 'none', color }} aria-hidden />
            <Typography variant="body2">{line}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export default function SectionEffects({ icon, tone, title, lead, stops = [], goes, goesTitle = 'Ce qui continue' }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'flex', gap: 1.75, alignItems: 'flex-start', mb: 2 }}>
        <SectionGlyph icon={icon} tone={tone} size={44} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="sectionHeader">{title}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{lead}</Typography>
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {stops.length > 0 && <Block title="Ce qui s’arrête" lines={stops} Icon={HighlightOffIcon} color="error.main" />}
        <Block title={goesTitle} lines={goes} Icon={CheckCircleOutlineIcon} color="success.main" />
      </Box>
    </Box>
  );
}
