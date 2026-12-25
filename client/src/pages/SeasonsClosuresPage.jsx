/**
 * SeasonsClosuresPage — `/parametres/vacances-fermetures[/:section]`, « Fermetures & absences »
 * (specs/pricing/closures-absences-split.md rules 1-4).
 *
 * One page, several sections told apart by what they stop: « Fermetures » and « Absences » are core; the plugins add
 * theirs through the slot `closures.tabs` (the school holidays). From `md` a sub-menu column sits left of the open
 * section; below, the page opens on the list of sections and a section opens full width with a back arrow.
 * Each section owns its URL; its « add » action sits in the page bar (a button at the bottom of the phone), and the
 * open section hands its handler over through `addRef`.
 *
 * A plugin section is `{ key, label, description, Icon, tone, addLabel, order, Component, fetchCount }`:
 * `Component` receives `{ addRef, onChanged }`, `fetchCount()` answers the count of its current and upcoming entries.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import { Navigate, useNavigate, useParams } from 'react-router';
import PageActionBar from '../components/PageActionBar';
import LoadingState from '../components/LoadingState';
import SectionNav from '../components/SectionNav';
import EstablishmentClosuresPage from './EstablishmentClosuresPage';
import OperatorAbsencesPage from './OperatorAbsencesPage';
import { CLOSURES_PATH, CLOSURES_SECTION, ABSENCES_SECTION } from '../constants/closuresSections';
import { calendarApi } from '../services/calendarApi';
import { useSlot } from '../plugins/sdk/useSlot';
import { Contribution } from '../plugins/sdk/Slot';

const TITLE = 'Fermetures & absences';
const countOf = (rows) => (rows || []).filter((row) => row.status !== 'past').length;

const CORE = [
  { ...CLOSURES_SECTION, Component: EstablishmentClosuresPage, fetchCount: async () => countOf(await calendarApi.getEstablishmentClosures()) },
  { ...ABSENCES_SECTION, Component: OperatorAbsencesPage, fetchCount: async () => countOf(await calendarApi.getAbsences()) },
];

export default function SeasonsClosuresPage() {
  const { section: sectionKey } = useParams();
  const navigate = useNavigate();
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  const pluginSections = useSlot('closures.tabs');
  const sections = [...CORE, ...pluginSections];
  const addRef = useRef(null);
  const [counts, setCounts] = useState({});
  const [countsToken, setCountsToken] = useState(0);
  const onChanged = useCallback(() => setCountsToken((n) => n + 1), []);

  const sectionKeys = sections.map((s) => s.key).join('|');
  useEffect(() => {
    let stale = false;
    sections.forEach((s) => {
      // The count only informs: a section that cannot be counted shows none.
      Promise.resolve().then(() => s.fetchCount()).then((n) => { if (!stale) setCounts((prev) => ({ ...prev, [s.key]: n })); }).catch(() => {});
    });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKeys, countsToken]);

  const open = sections.find((s) => s.key === sectionKey);
  if (sectionKey && !open) return <Navigate to={CLOSURES_PATH} replace />;
  const current = open || (phone ? null : sections[0]);
  const go = (key) => navigate(`${CLOSURES_PATH}/${key}`);
  const add = () => { if (addRef.current) addRef.current(); };

  const items = sections.map((s) => ({
    key: s.key, label: s.label, description: s.description, icon: <s.Icon />, tone: s.tone, count: counts[s.key],
  }));
  const nav = <SectionNav items={items} value={phone ? null : current.key} onSelect={go} chevron={phone} ariaLabel="Rubriques" />;
  const addButton = current && (
    <Button key="add" variant="contained" size="small" startIcon={<AddIcon />} onClick={add}>{current.addLabel}</Button>
  );

  let content = null;
  if (current) {
    const body = <current.Component key={current.key} addRef={addRef} onChanged={onChanged} />;
    content = current.pluginId
      ? <Contribution pluginId={current.pluginId} fallback={<LoadingState label={`Chargement : ${current.label}…`} />}>{body}</Contribution>
      : body;
  }

  return (
    <Box>
      <PageActionBar
        title={phone && current ? current.label : TITLE}
        onBack={phone && current ? () => navigate(CLOSURES_PATH) : undefined}
        actionsBefore={!phone && addButton ? [{ node: addButton }] : []}
      />
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 3, px: { xs: 1.5, sm: 2, md: 3 }, py: { xs: 2, md: 3 }, maxWidth: 1240, mx: 'auto' }}>
        {(!phone || !current) && (
          <Box sx={{ width: { xs: '100%', md: 260 }, flex: 'none', position: { md: 'sticky' }, top: { md: 'calc(var(--gf-page-bar-bottom, 64px) + 16px)' } }}>{nav}</Box>
        )}
        {current && <Box sx={{ flex: 1, minWidth: 0, maxWidth: 900 }}>{content}</Box>}
      </Box>
      {phone && current && (
        <Box sx={{ position: 'sticky', bottom: 0, p: 1.5, pb: 'calc(12px + env(safe-area-inset-bottom))', bgcolor: 'background.default' }}>
          <Button fullWidth variant="contained" startIcon={<AddIcon />} onClick={add} sx={{ minHeight: 48 }}>{current.addLabel}</Button>
        </Box>
      )}
    </Box>
  );
}
