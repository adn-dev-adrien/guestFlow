/**
 * DayEventTile — one thing that happens on the home's « Événements à venir » list
 * (specs/planning/dashboard-upcoming-events.md rules 9-11), drawn as the planning's one line (`PlanningLine`,
 * specs/planning/planning-two-views.md rule 15): the hour, a pictogram for what it is (departure, arrival, session), the guest, one
 * grey line, the ticks. The tile decides nothing: the server sent the kind, the place, the hour and whether it is done.
 *
 * Props:
 *   kind        'departure' | 'arrival' | 'session' | 'stay'   picks the pictogram and its tint
 *   name        string                                the guest
 *   meta?       string                                the grey line (the property first; for a session the resource and its hours)
 *   time        string                                the hour, as the server sends it
 *   done?       boolean                               quiet line
 *   badges?     [{ label, status }]                   what needs action, visible on the closed line
 *   ticks?      [{ label, caption, checked, onChange, disabled?, tooltip? }]
 *   action?     ReactNode                             the SAS button, drawn before the ticks
 *   detail?     ReactNode                             what opens with the line (or behind `detailSummary`)
 *   detailSummary? string                             with an `onClick`: the summary row that folds the detail (`PlanningLine`)
 *   status?     ReactNode                             under the line, never folded
 *   onClick?    () => void                            a line without detail that opens the fiche
 */
import React from 'react';
import FlightLandIcon from '@mui/icons-material/FlightLand';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import HotTubIcon from '@mui/icons-material/HotTub';
import NightShelterIcon from '@mui/icons-material/NightShelter';
import PlanningLine from './PlanningLine';

const KINDS = {
  departure: { Icon: FlightTakeoffIcon, tone: 'neutral' },
  arrival: { Icon: FlightLandIcon, tone: 'success' },
  session: { Icon: HotTubIcon, tone: 'warning' },
  stay: { Icon: NightShelterIcon, tone: 'neutral' },
};

export default function DayEventTile({
  kind, name, meta, time, done = false, badges, ticks, action, detail, detailSummary, status, onClick,
}) {
  const { Icon, tone } = KINDS[kind] || KINDS.arrival;
  return (
    <PlanningLine
      data-testid="day-event-tile"
      data-kind={kind}
      data-done={done ? 'true' : 'false'}
      title={name}
      time={time}
      icon={<Icon />}
      tone={tone}
      meta={meta}
      done={done}
      badges={badges}
      ticks={ticks}
      actions={action}
      detail={detail}
      detailSummary={detailSummary}
      status={status}
      onClick={onClick}
    />
  );
}
