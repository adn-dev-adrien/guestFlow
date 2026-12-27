/**
 * DashboardKeyFigures — the home's two figures of the current month (specs/planning/dashboard-day-strip-and-key-figures.md
 * rules 10-13): « Encaissé ce mois » and « Occupation du mois », each opening the Suivi financier on that month. The server
 * answers the values, captions and year-over-year; this loads them and only formats the numbers. It loads on its own, so the
 * day's lists never wait for it: two skeleton tiles while loading, an `ErrorAlert` with « Réessayer » when it fails.
 *
 * No props. The caller draws it only for a user who may open the Suivi financier (never reception: no request is made).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Skeleton } from '@mui/material';
import ErrorAlert from './ErrorAlert';
import SelectableTile from './SelectableTile';
import { dashboardApi } from '../services/dashboardApi';
import { formatCurrencyRounded, formatPercent } from '../utils/formatters';

const FORMATS = { amount: formatCurrencyRounded, percent: formatPercent };
const GRID_SX = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: { xs: 1, sm: 1.5 }, mb: 2 };

export default function DashboardKeyFigures() {
  const [figures, setFigures] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    dashboardApi.getKeyFigures().then((data) => setFigures(data.figures)).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (failed) return <ErrorAlert message="Impossible de charger les chiffres du mois." onRetry={load} sx={{ mb: 2 }} />;
  if (!figures) {
    return (
      <Box sx={GRID_SX} data-testid="key-figures-loading">
        <Skeleton variant="rounded" height={88} />
        <Skeleton variant="rounded" height={88} />
      </Box>
    );
  }
  return (
    <Box component="section" aria-label="Chiffres du mois" sx={GRID_SX} data-testid="key-figures">
      {figures.map((figure) => {
        const format = FORMATS[figure.format] || String;
        const { comparison } = figure;
        return (
          <Box
            key={figure.key}
            component={RouterLink}
            to={figure.href}
            aria-label={`${figure.label} : ${format(figure.value)}`}
            sx={{ display: 'block', color: 'inherit', textDecoration: 'none', borderRadius: 1, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}
          >
            <SelectableTile
              label={figure.label}
              value={format(figure.value)}
              caption={figure.caption || undefined}
              selected={false}
              comparison={comparison ? { change: comparison.change, previous: comparison.previous == null ? undefined : format(comparison.previous), unit: comparison.unit } : undefined}
            />
          </Box>
        );
      })}
    </Box>
  );
}
