// Vacances scolaires — client module (specs/plugins/plugins-phase-1-sdk.md §3.C).
import { createElement, lazy } from 'react';
import { Navigate } from 'react-router';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import { ZONE_COLORS, ZONE_KEYS } from './zoneColors';
import countCurrent from './countCurrent';

const SchoolHolidaysPage = lazy(() => import('./SchoolHolidaysPage'));

// specs/pricing/closures-absences-split.md rule 4 — the former address opens its section.
const SchoolHolidaysRedirect = () => createElement(Navigate, { to: '/parametres/vacances-fermetures/vacances-scolaires', replace: true });

export default {
  id: 'school-holidays',
  contributes: {
    routes: [{ path: '/school-holidays', Component: SchoolHolidaysRedirect, roles: ['admin'] }],
    // A section of Paramètres › Fermetures & absences, after the two core ones (specs/pricing/closures-absences-split.md rules 1-2).
    'closures.tabs': [{
      key: 'vacances-scolaires',
      label: 'Vacances scolaires',
      description: 'Zones A, B, C · repères du calendrier',
      Icon: SchoolOutlinedIcon,
      tone: 'warning',
      addLabel: 'Ajouter une période',
      order: 10,
      Component: SchoolHolidaysPage,
      fetchCount: countCurrent,
    }],
    'calendar.dayMarkers': [{
      key: 'school-holidays',
      load: () => import('./markers').then((m) => m.load()),
      legend: ZONE_KEYS.map((z) => ({ key: `zone-${z}`, color: ZONE_COLORS[z], label: `Zone ${z}` })),
      legendCaption: 'vacances scolaires',
    }],
  },
};
