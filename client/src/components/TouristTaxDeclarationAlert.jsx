/**
 * TouristTaxDeclarationAlert — « Taxe de séjour à déclarer » on the home
 * (specs/tourist-tax/tourist-tax-declaration-due-alert.md rule 7): one line per (month, logement) still to declare,
 * newest month first, as the server gives them (GET /api/finance/tourist-tax/declarations-due) — month label, logement,
 * amount, « En retard » on a late line. The card computes and judges nothing.
 *
 * Self-contained: `attention` is the home's summary of the subject. A line opens the tourist-tax report on that month
 * and logement, filtered on what is still to declare; « Ouvrir la taxe de séjour » opens the oldest line's month, all
 * logements. Renders nothing when the list is empty or the fetch fails.
 */
import React, { useEffect, useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { useNavigate } from 'react-router';
import { financeApi } from '../services/financeApi';
import AttentionCard from './AttentionCard';
import StatusBadge from './StatusBadge';
import { formatCurrency } from '../utils/formatters';

const PAGE = '/finance/tourist-tax';

export default function TouristTaxDeclarationAlert({ attention }) {
  const navigate = useNavigate();
  const [lines, setLines] = useState([]);

  useEffect(() => {
    let alive = true;
    financeApi.getTouristTaxDeclarationsDue()
      .then((payload) => { if (alive) setLines(Array.isArray(payload?.lines) ? payload.lines : []); })
      .catch(() => { if (alive) setLines([]); });
    return () => { alive = false; };
  }, []);

  if (lines.length === 0) return null;

  // The server sends the lines newest first: the oldest month is the last one.
  const oldestMonth = lines[lines.length - 1].month;
  const lineUrl = (line) => `${PAGE}?period=month&month=${line.month}&propertyId=${line.propertyId}&declaration=todo`;

  return (
    <AttentionCard
      attention={attention}
      actions={[{ label: 'Ouvrir la taxe de séjour', onClick: () => navigate(`${PAGE}?period=month&month=${oldestMonth}&declaration=todo`) }]}
    >
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {lines.map((line) => (
          <li key={`${line.month}-${line.propertyId}`}>
            <ButtonBase
              onClick={() => navigate(lineUrl(line))}
              sx={{
                width: '100%', minHeight: 44, py: 0.75, gap: 1.5, textAlign: 'left',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                borderRadius: 1,
                '&:hover': { bgcolor: 'action.hover' },
                '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{line.monthLabel}</Typography>
                  {line.late && <StatusBadge status="error" label="En retard" />}
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{line.propertyName}</Typography>
              </Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
                {formatCurrency(line.amount)}
              </Typography>
            </ButtonBase>
          </li>
        ))}
      </Box>
    </AttentionCard>
  );
}
