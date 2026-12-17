/**
 * SeasonsListCard — the table (cards on phones) of the property's seasons with their edit and delete actions.
 * Presentational: the seasons and handlers come from PropertyPricingSeasonsPage.
 *
 * Props: the seasons list and its handlers, as named in the destructuring below.
 */

import { Card, CardContent, Typography, Box, Button, TableHead, TableRow, TableCell, TableBody } from '@mui/material';
import { formatCurrency } from '../../utils/formatters';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import EmptyState from '../../components/EmptyState';
import TableCard from '../../components/TableCard';
import { SeasonIdentity, SeasonRanges } from './seasonsPageParts';

export default function SeasonsListCard({
  isCompact, seasons, recipesOn, upcomingRanges, openEditSeason, setDeleteTarget,
}) {
  return (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="sectionHeader" sx={{ mb: 2 }}>Saisons</Typography>

        {/* Below md the table is a card list: at 390 px the 980 px-wide table meant scrolling
            2,6 screens sideways to read one season, every date cut mid-way. CLAUDE.md §Responsive:
            cards or stacked rows on the small breakpoints, a true <Table> from md up. Both render
            the SAME <SeasonIdentity> and <SeasonRanges>, so they cannot drift. */}
        {isCompact ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {seasons.map((s) => (
              <Card key={s.id} variant="outlined">
                <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                  <SeasonIdentity season={s} recipesOn={recipesOn} />
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, mt: 1 }}>
                    <SeasonRanges season={s} ranges={upcomingRanges(s)} />
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1.25, color: 'text.secondary' }}>
                    <Typography variant="caption">{s.pricingMode === 'progressive' ? 'Dégressif' : 'Fixe'}</Typography>
                    <Typography variant="caption">·</Typography>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.primary' }}>
                      {formatCurrency(Number(s.pricePerNight || 0))} / nuit
                    </Typography>
                    <Typography variant="caption">·</Typography>
                    <Typography variant="caption">
                      {s.minNights}{s.maxNights ? ` – ${s.maxNights}` : ''} nuit{(s.maxNights || s.minNights) > 1 ? 's' : ''}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                    <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={() => openEditSeason(s)}>Modifier</Button>
                    <Button size="small" color="error" startIcon={<DeleteIcon fontSize="small" />} onClick={() => setDeleteTarget(s)}>Supprimer</Button>
                  </Box>
                </CardContent>
              </Card>
            ))}
            {seasons.length === 0 && <EmptyState message="Aucune saison." py={4} />}
          </Box>
        ) : (
        // 860, not 980: at 1280 next to the drawer the 980 floor overflowed by 36 px and cut
        // « Supprimer » (2026-10-27 audit). The actions stack in their own narrow column.
        <TableCard minWidth={860}>
            <TableHead>
              <TableRow>
                <TableCell>Saison</TableCell>
                <TableCell>Dates</TableCell>
                <TableCell>Type</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Tarif base 1 nuit</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Min – max nuits</TableCell>
                <TableCell></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {seasons.map((s) => (
                <TableRow key={s.id}>
                  <TableCell><SeasonIdentity season={s} recipesOn={recipesOn} /></TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                      <SeasonRanges season={s} ranges={upcomingRanges(s)} />
                    </Box>
                  </TableCell>
                  <TableCell>{s.pricingMode === 'progressive' ? 'Dégressif' : 'Fixe'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(Number(s.pricePerNight || 0))}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{s.minNights}{s.maxNights ? ` – ${s.maxNights}` : ''}</TableCell>
                  <TableCell sx={{ width: 1 }}>
                    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                      <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={() => openEditSeason(s)}>Modifier</Button>
                      <Button size="small" color="error" startIcon={<DeleteIcon fontSize="small" />} onClick={() => setDeleteTarget(s)}>Supprimer</Button>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
              {seasons.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} sx={{ p: 0, border: 0 }}>
                    <EmptyState message="Aucune saison." py={4} />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
        </TableCard>
        )}
      </CardContent>
    </Card>
  );
}
