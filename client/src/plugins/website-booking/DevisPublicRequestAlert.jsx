/**
 * DevisPublicRequestAlert — the devis created from the public website (booking requests) still
 * waiting to be handled (specs/site/site-booking-notifications.md §3 rule 5), as a subject of the home:
 * count and « N devis en attente » from the server (specs/planning/shell-and-home-day-first.md rule 6), drawn
 * by `AttentionCard`, with ONE clickable row per request that opens its devis
 * (specs/devis/devis-created-date-and-home-rows.md rules 5-9). « Voir les devis » opens the Devis list
 * filtered on website requests.
 *
 * Fetches its own list on mount and every 5 minutes, like the « Nouvelles réservations » card; renders
 * nothing when the list is empty or the fetch fails (a dashboard card must never break the page).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Divider, Stack, Typography } from '@mui/material';
import {
  api, AttentionCard, ReservationLinkLine, devisPath, displayDateShort, relativeFromNow,
} from '../sdk';

const REFRESH_MS = 5 * 60 * 1000;

export default function DevisPublicRequestAlert({ attention }) {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await api.getPublicDevisPending();
      setRequests(Array.isArray(payload?.alerts) ? payload.alerts : []);
    } catch {
      setRequests([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  if (requests.length === 0) return null;

  return (
    <AttentionCard attention={attention} actions={[{ label: 'Voir les devis', onClick: () => navigate('/devis?origin=public') }]}>
      <Stack divider={<Divider flexItem />} spacing={0.5}>
        {requests.map((request) => (
          <ReservationLinkLine
            key={request.id}
            to={devisPath(request)}
            ariaLabel={`Ouvrir le devis ${request.devisNumber} de ${request.clientName}`}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {request.clientName}
              {request.propertyName ? ` · ${request.propertyName}` : ''}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Du <strong>{displayDateShort(request.startDate)}</strong> au <strong>{displayDateShort(request.endDate)}</strong>
            </Typography>
            {request.createdAt && (
              <Typography variant="caption" color="text.secondary">
                Reçue {relativeFromNow(request.createdAt)}
              </Typography>
            )}
          </ReservationLinkLine>
        ))}
      </Stack>
    </AttentionCard>
  );
}
