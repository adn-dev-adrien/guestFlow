/**
 * PlaceList — « Lieux » (specs/guest-app/guest-app-studio-subject-interface.md rule 15): every instance of every `places` subject, in the subject's order then name, with its
 * subject's glyph. A place left out of the app stays listed, greyed with the server's `stateLabel` (« Hors application »), so it can be switched on from its Infos screen.
 *
 * Props: `title` (the group's), `places` (`[{ key, name, enabled, stateLabel, icon }]`), `currentKey`, `onSelect(place)`.
 */
import {
  List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
} from '@mui/material';
import StudioIcon from './StudioIcon';

function Place({ place, selected, onClick }) {
  return (
    <ListItemButton selected={selected} aria-current={selected ? 'page' : undefined} onClick={onClick} sx={{ borderRadius: 2, minHeight: 44, opacity: place.enabled ? 1 : 0.62 }}>
      <ListItemIcon sx={{ minWidth: 36 }}><StudioIcon name={place.icon} /></ListItemIcon>
      <ListItemText
        primary={place.name}
        secondary={place.stateLabel}
        slotProps={{ primary: { sx: { fontWeight: selected ? 600 : 500 } }, secondary: { sx: { fontSize: 12 } } }}
      />
    </ListItemButton>
  );
}

export default function PlaceList({
  title, places, currentKey = null, onSelect,
}) {
  return (
    <List dense aria-label={title} subheader={<ListSubheader disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px' }}>{title}</ListSubheader>}>
      {places.map((p) => <Place key={p.key} place={p} selected={p.key === currentKey} onClick={() => onSelect(p)} />)}
    </List>
  );
}
