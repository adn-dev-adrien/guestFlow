/**
 * ClientSectionCard — the « Client » card of a booking fiche (reservation fiche, session fiche).
 * specs/resources/outside-booking-fiche-page.md rules 22-23.
 *
 * With a client attached: a highlighted chip (name + pencil) that opens the client dialog, the `badges` slot,
 * « Changer le client » / « Nouveau client », and the `footer` slot (the CGV acceptance lines). Without one, or
 * while the operator changes it: the search Autocomplete and « Nouveau client ». The parent owns the client
 * dialog and the search-open state (controlled through `searchOpen` / `onSearchOpenChange`).
 *
 * Props:
 *   client               { firstName, lastName, … } | null   the attached client
 *   clients              array      options of the search (`{ id, lastName, firstName, email }`)
 *   clientId             number | ''  id of the attached client, to select it in the Autocomplete
 *   searchOpen           boolean    the search is shown even with a client attached
 *   onSearchOpenChange   (open: boolean) => void
 *   onSearchInput        (text: string) => void   typed text of the search
 *   onPick               (client) => void         a client was chosen from the search
 *   onEdit               () => void               chip clicked → open the client dialog in edit mode
 *   onCreate             () => void               « Nouveau client »
 *   badges?              ReactNode  row of badges under the chip (language, origin…)
 *   footer?              ReactNode  below the buttons (terms acceptance lines)
 *   renderSearch?        ({ autoFocus }) => ReactNode   replaces the search Autocomplete (the session fiche's picker, ordered by stay)
 *   foldable?            boolean    a stored reservation: « Changer le client » / « Nouveau client » sit behind « Modifier » on the title
 *                                   row, closed at each opening (specs/reservations/reservation-fiche-declutter.md rule 27)
 *   title?               string     card title (default « Client »)
 *   cardSx?, contentSx?  forwarded to `FicheSectionCard`
 */
import React, { useState } from 'react';
import { Autocomplete, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import EditIcon from '@mui/icons-material/Edit';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import PersonAddAltIcon from '@mui/icons-material/PersonAddAlt1';
import { COARSE_POINTER, TOUCH_TARGET } from '../../utils/touchHitArea';
import FicheSectionCard from './FicheSectionCard';
import FoldToggle from '../FoldToggle';

export default function ClientSectionCard({
  client,
  clients,
  clientId,
  searchOpen,
  onSearchOpenChange,
  onSearchInput,
  onPick,
  onEdit,
  onCreate,
  badges = null,
  footer = null,
  renderSearch = null,
  title = 'Client',
  foldable = false,
  cardSx,
  contentSx,
}) {
  const [open, setOpen] = useState(false);
  const folded = foldable && !open;
  const attached = Boolean(client) && !searchOpen;
  return (
    <FicheSectionCard
      title={title}
      aside={foldable && attached ? <FoldToggle expanded={open} onToggle={() => setOpen((v) => !v)}>{open ? 'Replier' : 'Modifier'}</FoldToggle> : null}
      asidePlacement="end"
      headerMb={foldable && attached ? 1 : undefined}
      cardSx={cardSx}
      contentSx={contentSx}
    >
      <Stack spacing={1.25}>
        {client && !searchOpen ? (
          <>
            {/* Attached client — bold name, click to edit the fiche (mirrors the inline
                edit affordance). "Changer le client" reveals the search to attach another. */}
            {/* Highlighted client card (specs/emails/email-client-language-and-fiche-polish.md §3 rule 7):
                soft primary tint + thin border so the guest's name stands out, harmonious with the theme. */}
            <Box
              role="button"
              tabIndex={0}
              onClick={onEdit}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEdit(); } }}
              sx={{
                display: 'inline-flex', alignItems: 'center', gap: 0.75, width: 'fit-content', maxWidth: '100%',
                cursor: 'pointer', px: 1.25, py: 0.75, borderRadius: 2, mt: -0.25,
                // 35 px tall: a finger needs 44 (specs/design-system/ds-components.md rule 21, 2026-10-27 audit).
                [COARSE_POINTER]: { minHeight: TOUCH_TARGET },
                bgcolor: (t) => alpha(t.palette.primary.main, 0.08),
                border: '1px solid',
                borderColor: (t) => alpha(t.palette.primary.main, 0.22),
                transition: 'background-color .15s ease, border-color .15s ease',
                '&:hover': {
                  bgcolor: (t) => alpha(t.palette.primary.main, 0.14),
                  borderColor: (t) => alpha(t.palette.primary.main, 0.35),
                },
              }}
            >
              <PersonOutlineIcon sx={{ fontSize: 18, color: 'primary.main' }} />
              <Typography sx={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1.3, color: 'primary.dark' }}>
                {`${client.firstName || ''} ${client.lastName || ''}`.trim() || 'Client'}
              </Typography>
              <EditIcon sx={{ fontSize: 16, color: (t) => alpha(t.palette.primary.main, 0.6) }} />
            </Box>
            {badges && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
                {badges}
              </Box>
            )}
            {!folded && (
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, flexWrap: 'wrap', alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'flex-end', gap: 1 }}>
              <Button size="small" variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => onSearchOpenChange(true)} sx={{ width: { xs: '100%', sm: 'auto' } }}>
                Changer le client
              </Button>
              <Button size="small" variant="outlined" startIcon={<PersonAddAltIcon />} onClick={onCreate} sx={{ width: { xs: '100%', sm: 'auto' } }}>
                Nouveau client
              </Button>
            </Box>
            )}
            {footer}
          </>
        ) : (
          <>
            {renderSearch ? renderSearch({ autoFocus: searchOpen }) : (
            <Autocomplete
              options={clients}
              getOptionLabel={(c) => (c.id ? [`${c.lastName} ${c.firstName}`, c.email].filter(Boolean).join(' — ') : '')}
              getOptionKey={(c) => c.id}
              value={clients.find((c) => c.id === clientId) || null}
              onInputChange={(_, val, reason) => { if (reason === 'input') onSearchInput(val); }}
              onChange={(_, val) => { if (val) { onPick(val); onSearchOpenChange(false); } }}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              renderInput={(params) => <TextField {...params} label="Rechercher un client" autoFocus={searchOpen} />}
              noOptionsText={
                <Button onClick={onCreate} size="small">Créer un nouveau client</Button>
              }
            />
            )}
            <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button size="small" variant="outlined" startIcon={<PersonAddAltIcon />} onClick={onCreate}>
                Nouveau client
              </Button>
            </Box>
          </>
        )}
      </Stack>
    </FicheSectionCard>
  );
}
