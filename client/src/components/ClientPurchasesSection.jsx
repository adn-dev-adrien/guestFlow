/**
 * ClientPurchasesSection — the « Achats » of a client sheet: everything the client bought, newest first, each line opening its own fiche
 * (specs/clients/client-purchases-and-merge.md rules 1-8). Collapsed by default, the count and the total stay visible as its subtitle.
 * The list, its order, its nesting, its labels and its total are the server's (`GET /clients/:id/purchases`): this only renders them.
 *
 * Props:
 *   clientId   number               the client whose purchases are read (re-read when it changes)
 *   fromUrl    string               the page the fiche's « Retour » comes back to (`?from=` of every link)
 *   onOpen     (path) => void       called with a line's fiche path, `?from=` appended
 */
import React, { useEffect, useState } from 'react';
import { Box, ButtonBase, Tooltip, Typography } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CollapsibleSection from './CollapsibleSection';
import StatusBadge from './StatusBadge';
import EmptyState from './EmptyState';
import ErrorAlert from './ErrorAlert';
import LoadingState from './LoadingState';
import { clientsApi } from '../services/clientsApi';
import { formatCurrency } from '../utils/formatters';
import { withFrom } from '../utils/navigation';

const STATUS_BADGE = { Annulé: 'neutral', Absent: 'warning', 'À venir': 'info' };
const numbers = { fontVariantNumeric: 'tabular-nums' };

function PurchaseLine({ entry, child = false, onOpen }) {
  const cancelled = entry.status === 'cancelled';
  const Row = entry.href ? ButtonBase : Box;
  return (
    <Row
      {...(entry.href ? { onClick: () => onOpen(entry.href), 'aria-label': `${entry.kindLabel} ${entry.title}` } : {})}
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'auto minmax(0, 1fr) auto', sm: 'auto minmax(0, 1fr) auto auto' },
        gridTemplateAreas: { xs: '"kind main chevron" ". amount ."', sm: '"kind main amount chevron"' },
        alignItems: 'center',
        columnGap: 1.5,
        rowGap: 0.25,
        width: '100%',
        minHeight: 44,
        px: 1.5,
        py: 1,
        pl: { xs: child ? 3 : 1.5, sm: child ? 5 : 1.5 },
        borderRadius: 2,
        textAlign: 'left',
        '&:hover': entry.href ? { bgcolor: 'action.hover' } : undefined,
      }}
    >
      <Box sx={{ gridArea: 'kind' }}><StatusBadge status="neutral" label={entry.kindLabel} /></Box>
      <Box sx={{ gridArea: 'main', minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography
            variant={child ? 'body2' : 'body1'}
            sx={{ fontWeight: 600, textDecoration: cancelled ? 'line-through' : 'none', color: cancelled ? 'text.secondary' : 'text.primary', overflowWrap: 'anywhere' }}
          >
            {entry.title}
          </Typography>
          {entry.statusLabel && <StatusBadge status={STATUS_BADGE[entry.statusLabel] || 'neutral'} label={entry.statusLabel} />}
          {entry.note && <StatusBadge status="neutral" label={entry.note} />}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={numbers}>{entry.dateLabel}</Typography>
      </Box>
      <Box sx={{ gridArea: 'amount', textAlign: { xs: 'left', sm: 'right' } }}>
        <Typography variant="body2" sx={{ fontWeight: 600, ...numbers, textDecoration: cancelled ? 'line-through' : 'none', color: cancelled ? 'text.secondary' : 'text.primary' }}>
          {formatCurrency(entry.amountCents / 100)}
        </Typography>
        {entry.includedLabel && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{entry.includedLabel}</Typography>}
      </Box>
      <ChevronRightIcon fontSize="small" aria-hidden sx={{ gridArea: 'chevron', color: 'text.secondary', visibility: entry.href ? 'visible' : 'hidden' }} />
    </Row>
  );
}

export default function ClientPurchasesSection({ clientId, fromUrl, onOpen }) {
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setState({ loading: true, error: '', data: null });
    clientsApi.getClientPurchases(clientId)
      .then((data) => { if (current) setState({ loading: false, error: '', data }); })
      .catch((err) => { if (current) setState({ loading: false, error: (err && err.message) || 'Impossible de charger les achats.', data: null }); });
    return () => { current = false; };
  }, [clientId, attempt]);

  const { loading, error, data } = state;
  let summary = 'Chargement…';
  if (error) summary = 'Lecture impossible';
  else if (data) summary = data.summaryLabel;
  const subtitle = (
    <Tooltip title={data && data.incomplete ? 'Achats incomplets' : ''}>
      <Typography variant="body2" color={error ? 'error' : 'text.secondary'} sx={numbers}>
        {summary}{data && data.incomplete ? ' · incomplet' : ''}
      </Typography>
    </Tooltip>
  );

  return (
    <CollapsibleSection title="Achats" subtitle={subtitle} ariaLabel="Achats du client" disableDivider>
      {loading && <LoadingState py={2} />}
      {error && <ErrorAlert message={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {data && data.entries.length === 0 && <EmptyState message="Aucun achat." py={2} />}
      {data && data.entries.length > 0 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {data.entries.map((entry) => (
            <React.Fragment key={entry.key}>
              <PurchaseLine entry={entry} onOpen={(href) => onOpen(withFrom(href, fromUrl))} />
              {entry.children.map((childEntry) => (
                <PurchaseLine key={childEntry.key} entry={childEntry} child onOpen={(href) => onOpen(withFrom(href, fromUrl))} />
              ))}
            </React.Fragment>
          ))}
        </Box>
      )}
    </CollapsibleSection>
  );
}
