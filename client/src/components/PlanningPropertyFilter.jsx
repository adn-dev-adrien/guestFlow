/**
 * PlanningPropertyFilter — the property filter of the planning's bar, shared by « À faire » and « Occupation »
 * (specs/planning/planning-two-views.md rule 4): one button that names the choice (« Tous les logements » or the property)
 * and opens a menu of the choices. On a phone it shrinks to its icon while all the properties are kept, and shows the property's name (truncated) beside the icon
 * once one is chosen, so a filtered list is never mistaken for the whole (rule 4, 2026-12-26); its accessible name stays the choice.
 *
 * Props:
 *   properties  [{ id, name }]            the choices after « Tous les logements »
 *   value       number | null             the property kept, `null` for all of them
 *   onChange    (id: number | null) => void
 */
import React, { useId, useState } from 'react';
import { Button, IconButton, Menu, MenuItem, Tooltip, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import HomeWorkOutlinedIcon from '@mui/icons-material/HomeWorkOutlined';
import { FILTER_ALL, FILTER_LABEL } from '../constants/planningCopy';

export default function PlanningPropertyFilter({ properties, value, onChange }) {
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('sm'));
  const [anchor, setAnchor] = useState(null);
  const menuId = useId();
  const current = properties.find((p) => p.id === value);
  const label = current ? current.name : FILTER_ALL;
  const accessibleName = `${FILTER_LABEL} : ${label}`;
  const open = (event) => setAnchor(event.currentTarget);
  const choose = (id) => { setAnchor(null); onChange(id); };
  const aria = { 'aria-label': accessibleName, 'aria-haspopup': 'menu', 'aria-expanded': Boolean(anchor), 'aria-controls': anchor ? menuId : undefined };
  return (
    <>
      {compact && !current ? (
        <Tooltip title={accessibleName}>
          <IconButton {...aria} color={current ? 'primary' : 'default'} onClick={open} sx={{ width: 44, height: 44, border: '1px solid', borderColor: 'divider' }}>
            <HomeWorkOutlinedIcon />
          </IconButton>
        </Tooltip>
      ) : (
        <Button {...aria} color="inherit" startIcon={<HomeWorkOutlinedIcon />} onClick={open} sx={{ minHeight: 44, maxWidth: compact ? 168 : 240, justifyContent: 'flex-start', '& .MuiButton-startIcon + *': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }}>
          <span>{label}</span>
        </Button>
      )}
      <Menu id={menuId} anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        <MenuItem selected={!current} onClick={() => choose(null)}>{FILTER_ALL}</MenuItem>
        {properties.map((p) => <MenuItem key={p.id} selected={p.id === value} onClick={() => choose(p.id)}>{p.name}</MenuItem>)}
      </Menu>
    </>
  );
}
