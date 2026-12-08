/**
 * UpcomingEventsList — the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md rules 8, 12): one section, one tile per event
 * in the order the server sent, with a day heading where the server's `dayLabel` changes. Empty, it takes one folded line (`FoldedDayList`).
 *
 * Props:
 *   events      [{ key, dayLabel?, ... }]            as GET /api/planning/today sends them; the list reorders and filters nothing
 *   renderEvent (event) => ReactNode                 the tile of one event
 *   after?      ReactNode                            rendered under the list or its folded line (the « Prochaine arrivée » block)
 */
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import FoldedDayList from './FoldedDayList';
import { NO_EVENT_TODAY, UPCOMING_EVENTS_TITLE } from '../constants/planningCopy';

export default function UpcomingEventsList({ events, renderEvent, after }) {
  if (events.length === 0) {
    return <FoldedDayList title={UPCOMING_EVENTS_TITLE} empty emptyText={NO_EVENT_TODAY} after={after} />;
  }
  return (
    <Box>
      <Typography variant="sectionHeader" gutterBottom>{UPCOMING_EVENTS_TITLE}</Typography>
      <Stack spacing={1.25}>
        {events.map((event, index) => (
          <React.Fragment key={event.key}>
            {event.dayLabel && event.dayLabel !== (events[index - 1] || {}).dayLabel && (
              <Typography
                component="h3"
                variant="caption"
                sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', pt: index === 0 ? 0 : 1 }}
              >
                {event.dayLabel}
              </Typography>
            )}
            {renderEvent(event)}
          </React.Fragment>
        ))}
      </Stack>
      {after}
    </Box>
  );
}
