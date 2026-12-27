/**
 * StudioShell — the studio's frame (rules 47-48, specs/guest-app/guest-app-studio-subject-interface.md rule 15): a top bar (« Studio du livret », back to GuestFlow), a
 * side navigation read from `GET /studio/subjects` — « Lieux » (every instance of every `places` subject, by subject order then name, greyed when out of the app), the
 * screens of the place chosen, then each other group (« Réglages »: the singleton subjects' screens) — and the screen. From 900 px the navigation is a column;
 * below, a drawer behind the menu button. Every move goes through the dirty-form guard.
 *
 * Props: `groups` (`GET /studio/subjects`), `children` (the routed screen).
 */
import { useState } from 'react';
import { useLocation } from 'react-router';
import {
  AppBar, Box, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
  Toolbar, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import MenuIcon from '@mui/icons-material/Menu';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PlaceList from './PlaceList';
import { ScreenIcon } from './StudioIcon';
import { PageTitleProvider, usePageTitle } from '@guestflow/hooks/usePageTitle';
import { useGuardedNavigate } from '../hooks/useDirtyGuard';
import { firstPlace, parsePath, screenPath } from '../utils/studioPaths';

const NAV_WIDTH = 248;
const itemSx = { borderRadius: 2, minHeight: 44 };
const subheaderSx = { bgcolor: 'transparent', lineHeight: '32px' };

function ScreenList({ name, title = name, subject, id, current, onGo }) {
  return (
    <List dense aria-label={name} subheader={<ListSubheader disableSticky sx={subheaderSx}>{title}</ListSubheader>}>
      {subject.screens.map((s) => {
        const active = current === s.key;
        return (
          <ListItemButton key={s.key} selected={active} aria-current={active ? 'page' : undefined} sx={itemSx} onClick={() => onGo(screenPath(subject, id, s.key), { subject, id })}>
            <ListItemIcon sx={{ minWidth: 36 }}><ScreenIcon screen={s} subject={subject} /></ListItemIcon>
            <ListItemText primary={s.title} />
          </ListItemButton>
        );
      })}
    </List>
  );
}

function Navigation({ groups, onGo }) {
  const { pathname } = useLocation();
  const here = parsePath(pathname, groups);
  const [last, setLast] = useState(null);
  const placesGroup = groups.find((g) => g.key === 'places');
  const places = placesGroup ? placesGroup.subjects.flatMap((s) => s.instances.map((i) => ({
    key: `${s.type}:${i.id}`, subject: s, id: i.id, name: i.name, enabled: i.enabled, stateLabel: i.stateLabel, icon: s.icon,
  }))) : [];
  const first = firstPlace(groups);
  const open = here && !here.subject.singleton && places.some((p) => p.key === `${here.subject.type}:${here.id}`) ? { subject: here.subject, id: here.id } : null;
  const picked = open || last || (first ? { subject: first.subject, id: first.instance.id } : null);
  const place = picked ? places.find((p) => p.key === `${picked.subject.type}:${picked.id}`) : null;
  const go = (to, next) => { if (next) setLast(next); onGo(to); };
  const currentScreen = (open && here.screen) || null;
  const screenOf = (subject) => (subject.screens.some((s) => s.key === currentScreen) ? currentScreen : subject.screens[0].key);
  return (
    <Box component="nav" aria-label="Studio" sx={{ px: 1.5, py: 1 }}>
      {placesGroup ? (
        <PlaceList
          title={placesGroup.title}
          places={places}
          currentKey={open ? `${open.subject.type}:${open.id}` : null}
          onSelect={(p) => go(screenPath(p.subject, p.id, screenOf(p.subject)), { subject: p.subject, id: p.id })}
        />
      ) : null}
      <Divider sx={{ my: 1 }} />
      {place ? (
        <ScreenList name={`Écrans de ${place.name}`} title={place.name} subject={place.subject} id={place.id} current={open ? currentScreen : null} onGo={go} />
      ) : null}
      {groups.filter((g) => g.key !== 'places').map((g) => (
        <Box key={g.key}>
          <Divider sx={{ my: 1 }} />
          <List dense aria-label={g.title} subheader={<ListSubheader disableSticky sx={subheaderSx}>{g.title}</ListSubheader>}>
            {g.subjects.flatMap((s) => s.screens.map((sc) => {
              const active = here && here.subject.type === s.type && here.screen === sc.key;
              return (
                <ListItemButton key={`${s.type}:${sc.key}`} selected={Boolean(active)} aria-current={active ? 'page' : undefined} sx={itemSx} onClick={() => go(screenPath(s, 'main', sc.key))}>
                  <ListItemIcon sx={{ minWidth: 36 }}><ScreenIcon screen={sc} subject={s} /></ListItemIcon>
                  <ListItemText primary={sc.title} />
                </ListItemButton>
              );
            }))}
          </List>
        </Box>
      ))}
    </Box>
  );
}

function StudioFrame({ groups, children }) {
  const theme = useTheme();
  // On a phone the page bar leaves its title to the top bar (PageActionBar): the studio's own top bar shows it.
  const pageTitle = usePageTitle();
  const wide = useMediaQuery('(min-width:900px)');
  // The page bar hides its title under `sm` only: showing it here up to 900 px would print it twice.
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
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
          <Typography component="h1" sx={{ fontFamily: theme.typography.pageTitle?.fontFamily, fontWeight: 600, fontSize: 20, flex: 1 }} noWrap>{(phone && pageTitle) || 'Studio du livret'}</Typography>
          <Tooltip title="Retour à GuestFlow">
            <IconButton component="a" href="/" aria-label="Retour à GuestFlow" sx={{ width: 44, height: 44 }}><ArrowBackIcon /></IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>
      <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
        {wide ? (
          <Box sx={{ width: NAV_WIDTH, flexShrink: 0, position: 'sticky', top: { xs: 56, sm: 64 }, height: { xs: 'calc(100vh - 56px)', sm: 'calc(100vh - 64px)' }, overflowY: 'auto', borderRight: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Navigation groups={groups} onGo={onGo} />
          </Box>
        ) : (
          <Drawer open={open} onClose={() => setOpen(false)} slotProps={{ paper: { sx: { width: NAV_WIDTH + 16 } } }}>
            <Toolbar />
            <Navigation groups={groups} onGo={onGo} />
          </Drawer>
        )}
        <Box component="main" sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
      </Box>
    </Box>
  );
}

export default function StudioShell(props) {
  return <PageTitleProvider><StudioFrame {...props} /></PageTitleProvider>;
}
