/**
 * GroupedListingPriceGrid — « Prix à saisir » of one grouped listing (specs/platforms/grouped-listing-price-grid.md §6).
 * The nightly price to type on each channel per season of the lead property, the length-of-stay discount line, and « Marquer comme
 * reporté », which stores the grid so a later difference shows the reported value struck beside the new one. Every figure, the
 * refusal reason and the notice are the server's; this only renders.
 *
 * Props: listingId (number, required), canManage (default true).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { calendarApi } from '../services/calendarApi';
import { useToast } from './DialogProvider';
import ErrorAlert from './ErrorAlert';
import LoadingState from './LoadingState';
import TableCard from './TableCard';
import { formatCurrencyRounded, formatPercent } from '../utils/formatters';
import { formatPlatformLabel } from '../constants/platforms';
import { visuallyHidden } from '../utils/visuallyHidden';
import { DATA_CHANGED_EVENT } from '../constants/appEvents';

const NOWRAP = { whiteSpace: 'nowrap' };
const STICKY_FIRST = { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' };

const euro = (value) => (value == null ? '—' : formatCurrencyRounded(value));

// A changed value: the stored one struck through, then the new one; a screen reader hears « avant … maintenant … ».
const Spoken = ({ children }) => <Box component="span" sx={visuallyHidden}>{children}</Box>;

function Changed({ before, children }) {
  if (before == null) return children;
  return (
    // Positioned, so the hidden words stay inside the grid's sideways scroll instead of widening the page.
    <Box component="span" sx={{ position: 'relative' }}>
      <Spoken>avant </Spoken>
      <Typography component="s" variant="caption" color="text.secondary" sx={{ mr: 0.75 }}>{before}</Typography>
      <Spoken>maintenant </Spoken>
      {children}
    </Box>
  );
}

export default function GroupedListingPriceGrid({ listingId, canManage = true }) {
  const { showSuccess, showError } = useToast();
  const [grid, setGrid] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setGrid(await calendarApi.getListingPriceGrid(listingId));
    } catch {
      setLoadError(true);
    }
  }, [listingId]);
  useEffect(() => { load(); }, [load]);
  // A commission or a tariff saved elsewhere in the app moves these prices: never leave stale figures to be typed on a platform.
  useEffect(() => {
    window.addEventListener(DATA_CHANGED_EVENT, load);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, load);
  }, [load]);

  const markReported = async () => {
    setBusy(true);
    try {
      setGrid(await calendarApi.markListingPricesReported(listingId, grid.stamp));
      showSuccess('Prix marqués comme reportés.');
    } catch (err) {
      showError((err && err.message) || 'Action impossible.');
      if (err && err.status === 409) load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5, mt: 1.5 }} data-testid={`price-grid-${listingId}`}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>Prix à saisir</Typography>
      {loadError && <ErrorAlert message="Impossible de charger les prix." onRetry={load} />}
      {!loadError && !grid && <LoadingState py={2} label="Calcul des prix…" />}
      {grid && !grid.computable && <Typography variant="body2" color="text.secondary">{grid.reason}</Typography>}
      {grid && grid.computable && (
        <>
          {grid.notice && <Alert severity="warning" sx={{ mb: 1.5 }}>{grid.notice}</Alert>}
          <TableCard minWidth={420} cardSx={{ '& .MuiTableCell-root': { px: 1 }, '& .MuiTableCell-root:first-of-type': { pl: 2 } }}>
            <TableHead>
              <TableRow>
                <TableCell sx={STICKY_FIRST}>Canal</TableCell>
                <TableCell align="right">Commission</TableCell>
                {grid.seasons.map((s) => (
                  <TableCell key={s.id} align="right">
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{s.label}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ ...NOWRAP, display: 'block' }}>
                      {s.minNights} {s.minNights > 1 ? 'nuits min.' : 'nuit min.'}
                    </Typography>
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {grid.channels.map((c) => (
                <TableRow key={c.id}>
                  <TableCell sx={STICKY_FIRST}>
                    <Typography variant="body2" sx={{ fontWeight: c.isDirect ? 700 : 500 }}>{formatPlatformLabel(c.name)}</Typography>
                    {c.isDirect && c.directVia?.length > 0 && (
                      <Typography variant="caption" color="text.secondary">{c.directVia.join(', ')}</Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={NOWRAP}>{formatPercent(c.commissionPercent ?? 0)}</TableCell>
                  {grid.seasons.map((s) => (
                    <TableCell key={s.id} align="right" sx={{ fontWeight: 600, ...NOWRAP }} data-testid={`price-${c.id}-${s.label}`}>
                      <Changed before={s.reportedByChannel?.[c.id] != null ? euro(s.reportedByChannel[c.id]) : null}>{euro(s.byChannel[c.id])}</Changed>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </TableCard>

          {grid.discounts.length > 0 && (
            <Typography variant="body2" sx={{ mt: 1.5 }} data-testid="price-grid-discounts">
              {grid.discounts.map((d, i) => (
                <React.Fragment key={d.nights}>
                  {i > 0 && ' · '}
                  {`${d.nights} nuits `}
                  <Changed before={d.reportedPercent != null ? `−${d.reportedPercent} %` : null}>{`−${d.percent} %`}</Changed>
                </React.Fragment>
              ))}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            Pour {grid.guests} personnes, ménage compris ({euro(grid.cleaningTotal)}).
          </Typography>

          <Button
            variant="outlined"
            onClick={markReported}
            disabled={!canManage || busy || (grid.reportedAt != null && !grid.changed)}
            sx={{ mt: 1.5, minHeight: 44, width: { xs: '100%', sm: 'auto' } }}
          >
            Marquer comme reporté
          </Button>
        </>
      )}
    </Box>
  );
}
