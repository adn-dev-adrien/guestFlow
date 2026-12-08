/**
 * StudioShell — the studio's frame (rules 47-48): a top bar (« Studio du livret », back to GuestFlow), a side
 * navigation — the places (lodgings, then baths), then the chosen place's screens, then the settings every lodging shares — and the
 * screen. From 900 px the navigation is a column; below, a drawer behind the menu button. Every move between
 * screens goes through the dirty-form guard.
 *
 * Props: `lodgings`, `baths`, `children` (the routed screen).
 * A bath's screens are under `/bain/:resourceId/…` (specs/guest-app/guest-app-studio-bath-as-lodging.md rule 3).
 */
import { useState } from 'react';
import { useLocation } from 'react-router';
import {
  AppBar, Box, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
  Toolbar, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import MenuIcon from '@mui/icons-material/Menu';
import TuneIcon from '@mui/icons-material/Tune';
import HomeWorkOutlinedIcon from '@mui/icons-material/HomeWorkOutlined';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import ScheduleIcon from '@mui/icons-material/Schedule';
import ThermostatOutlinedIcon from '@mui/icons-material/ThermostatOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import HotTubOutlinedIcon from '@mui/icons-material/HotTubOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import LodgingSwitcher from './LodgingSwitcher';
import { useGuardedNavigate } from '../hooks/useDirtyGuard';

const NAV_WIDTH = 248;

const LODGING_SCREENS = [
  { key: 'modules', label: 'Modules', icon: <TuneIcon fontSize="small" /> },
  { key: 'infos', label: 'Infos du logement', icon: <HomeWorkOutlinedIcon fontSize="small" /> },
  { key: 'livret', label: 'Livret', icon: <MenuBookOutlinedIcon fontSize="small" /> },
  { key: 'boutique', label: 'Boutique', icon: <ShoppingBagOutlinedIcon fontSize="small" /> },
  { key: 'domotique', label: 'Domotique', icon: <ThermostatOutlinedIcon fontSize="small" /> },
];
const BATH_SCREENS = [
  { key: 'modules', label: 'Modules', icon: <TuneIcon fontSize="small" /> },
  { key: 'infos', label: 'Infos du bain', icon: <HotTubOutlinedIcon fontSize="small" /> },
  { key: 'livret', label: 'Livret', icon: <MenuBookOutlinedIcon fontSize="small" /> },
];
const SHARED_SCREENS = [
  { path: '/reglages/service', label: 'Service', icon: <ScheduleIcon fontSize="small" /> },
  { path: '/reglages/pratique', label: 'Pratique', icon: <StorefrontOutlinedIcon fontSize="small" /> },
  { path: '/reglages/application', label: 'Application', icon: <SettingsOutlinedIcon fontSize="small" /> },
  { path: '/reglages/photos', label: 'Photos', icon: <PhotoLibraryOutlinedIcon fontSize="small" /> },
];

const itemSx = { borderRadius: 2, minHeight: 44 };

/** `/12/livret/3` → `{ kind: 'lodging', id: 12, screen: 'livret' }`; `/bain/5/infos` → `{ kind: 'bath', id: 5, screen: 'infos' }`. */
function whereAmI(pathname) {
  const bath = /^\/bain\/(\d+)\/([a-z]+)/.exec(pathname);
  if (bath) return { kind: 'bath', id: Number(bath[1]), screen: bath[2] };
  const lodging = /^\/(\d+)\/([a-z]+)/.exec(pathname);
  return lodging ? { kind: 'lodging', id: Number(lodging[1]), screen: lodging[2] } : { kind: null, id: null, screen: null };
}

function ScreenList({ name, screens, isActive, onGo }) {
  return (
    <List dense aria-label={`Écrans de ${name}`} subheader={<ListSubheader disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px' }}>{name}</ListSubheader>}>
      {screens.map((s) => {
        const active = isActive(s.key);
        return (
          <ListItemButton key={s.key} selected={active} aria-current={active ? 'page' : undefined} sx={itemSx} onClick={() => onGo(s.key)}>
            <ListItemIcon sx={{ minWidth: 36 }}>{s.icon}</ListItemIcon>
            <ListItemText primary={s.label} />
          </ListItemButton>
        );
      })}
    </List>
  );
}

function Navigation({ lodgings, baths, onGo }) {
  const { pathname } = useLocation();
  const here = whereAmI(pathname);
  const [last, setLast] = useState(null);
  const first = lodgings.find((l) => l.enabled) || lodgings[0];
  const place = here.kind ? { kind: here.kind, id: here.id } : (last || (first ? { kind: 'lodging', id: first.propertyId } : null));
  const lodging = place && place.kind === 'lodging' ? lodgings.find((l) => l.propertyId === place.id) : null;
  const bath = place && place.kind === 'bath' ? baths.find((b) => b.resourceId === place.id) : null;
  const go = (to, next) => { if (next) setLast(next); onGo(to); };
  const lodgingScreen = here.kind === 'lodging' ? here.screen : 'modules';
  const bathScreen = here.kind === 'bath' && BATH_SCREENS.some((s) => s.key === here.screen) ? here.screen : 'modules';
  return (
    <Box component="nav" aria-label="Studio" sx={{ px: 1.5, py: 1 }}>
      <LodgingSwitcher
        lodgings={lodgings}
        baths={baths}
        currentId={here.kind === 'lodging' ? here.id : null}
        currentBathId={here.kind === 'bath' ? here.id : null}
        onSelect={(id) => go(`/${id}/${lodgingScreen}`, { kind: 'lodging', id })}
        onSelectBath={(id) => go(`/bain/${id}/${bathScreen}`, { kind: 'bath', id })}
      />
      <Divider sx={{ my: 1 }} />
      {lodging ? (
        <ScreenList
          name={lodging.name}
          screens={LODGING_SCREENS}
          isActive={(key) => here.kind === 'lodging' && here.id === lodging.propertyId && here.screen === key}
          onGo={(key) => go(`/${lodging.propertyId}/${key}`, { kind: 'lodging', id: lodging.propertyId })}
        />
      ) : null}
      {bath ? (
        <ScreenList
          name={bath.name}
          screens={BATH_SCREENS}
          isActive={(key) => here.kind === 'bath' && here.id === bath.resourceId && here.screen === key}
          onGo={(key) => go(`/bain/${bath.resourceId}/${key}`, { kind: 'bath', id: bath.resourceId })}
        />
      ) : null}
      <Divider sx={{ my: 1 }} />
      <List dense aria-label="Réglages" subheader={<ListSubheader disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px' }}>Réglages · tous les logements</ListSubheader>}>
        {SHARED_SCREENS.map((s) => (
          <ListItemButton key={s.path} selected={pathname === s.path} aria-current={pathname === s.path ? 'page' : undefined} sx={itemSx} onClick={() => go(s.path)}>
            <ListItemIcon sx={{ minWidth: 36 }}>{s.icon}</ListItemIcon>
            <ListItemText primary={s.label} />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );
}

export default function StudioShell({ lodgings, baths = [], children }) {
  const theme = useTheme();
  const wide = useMediaQuery('(min-width:900px)');
  const [open, setOpen] = useState(false);
  const go = useGuardedNavigate();
  const onGo = (to) => { setOpen(false); go(to); };
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="sticky" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider', zIndex: theme.zIndex.drawer + 1 }}>
        <Toolbar sx={{ gap: 1 }}>
          {!wide ? (
            <IconButton edge="start" aria-label="Ouvrir le menu du studio" onClick={() => setOpen(true)} sx={{ width: 44, height: 44 }}><MenuIcon /></IconButton>
          ) : null}
          <Typography component="h1" sx={{ fontFamily: theme.typography.pageTitle?.fontFamily, fontWeight: 600, fontSize: 20, flex: 1 }} noWrap>Studio du livret</Typography>
          <Tooltip title="Retour à GuestFlow">
            <IconButton component="a" href="/" aria-label="Retour à GuestFlow" sx={{ width: 44, height: 44 }}><ArrowBackIcon /></IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>
      <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
        {wide ? (
          <Box sx={{ width: NAV_WIDTH, flexShrink: 0, position: 'sticky', top: { xs: 56, sm: 64 }, height: { xs: 'calc(100vh - 56px)', sm: 'calc(100vh - 64px)' }, overflowY: 'auto', borderRight: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Navigation lodgings={lodgings} baths={baths} onGo={onGo} />
          </Box>
        ) : (
          <Drawer open={open} onClose={() => setOpen(false)} slotProps={{ paper: { sx: { width: NAV_WIDTH + 16 } } }}>
            <Toolbar />
            <Navigation lodgings={lodgings} baths={baths} onGo={onGo} />
          </Drawer>
        )}
        <Box component="main" sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
      </Box>
    </Box>
  );
}
