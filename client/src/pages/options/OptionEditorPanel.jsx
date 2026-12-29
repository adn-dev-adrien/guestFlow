/**
 * OptionEditorPanel — the option editor, in a SidePanel (specs/options/options-resources-ux.md rules 12-17).
 *
 * Sections, in order: Général, Logements et prix (with « Prix selon le moment »), Planning (manual options), Visibilité, then the
 * type-specific blocks of the options that carry them (Petit-déjeuner, Tapis de bain, Assurance), and « Linge » (the bathrobe switch,
 * listed for every option while the linen plugin is on). Every setting the former dialog had is still here. Validation is mirrored inline; the
 * server's 422 `details[]` land on their field. Saving closes the panel through `onSaved`.
 *
 * Live plugins add their own sections at the bottom (slot `options.fields`, usePluginFields, mirroring
 * `resources.fields`); one « Enregistrer » saves the option, then each of them.
 *
 * Props:
 *   open            boolean
 *   optionId        number|null     the option to edit; null = a new one
 *   initialCategory string          pre-fills a new option (the active category chip)
 *   properties      Array<{ id, name }>
 *   categories      string[]        labels offered as suggestions
 *   stayWideCategories string[]     the categories that already hold a « commune à tout le séjour » option (the server's list)
 *   onClose         () => void
 *   onSaved         ({ id, isNew }) => void
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, FormControl, FormControlLabel, FormHelperText, InputLabel, MenuItem, Select, Switch, TextField, Typography,
} from '@mui/material';
import { catalogueApi } from '../../services/catalogueApi';
import SidePanel, { SidePanelSection } from '../../components/SidePanel';
import LoadingState from '../../components/LoadingState';
import ErrorAlert from '../../components/ErrorAlert';
import OptionPropertyDefaultsMirror from '../../components/OptionPropertyDefaultsMirror';
import ExternalSaleFields from '../../components/ExternalSaleFields';
import useExternalVatRates from '../../hooks/useExternalVatRates';
import useOutsideSellability from '../../hooks/useOutsideSellability';
import { useToast } from '../../components/DialogProvider';
import { Contribution } from '../../plugins/sdk/Slot';
import { usePlugin } from '../../hooks/usePlugins';
import { HOURLY_RESOURCES, LINEN, WEBSITE_BOOKING } from '../../constants/plugins';
import { OPTION_PRICE_TYPES, TEXTS, UNIT_BY_PRICE_TYPE } from '../../constants/optionsResourcesTexts';
import CategoryField from './CategoryField';
import usePluginFields from './usePluginFields';
import OptionPropertyTable from './OptionPropertyTable';
import MomentPriceGrid from '../../components/MomentPriceGrid';
import {
  BathMatPerPropertyField, BathroomTowelCountsFields, BedLinenIncludesFields, BreakfastTimeField, PlanningCardSection,
} from './OptionSpecialSections';
import {
  emptyOptionForm, formFromOption, hasPropertyPrice, isBlank, momentPricingOffered, optionPayload, sectionOfField, validateOptionForm,
} from './optionForm';

export default function OptionEditorPanel({
  open, optionId, initialCategory = '', properties, categories, stayWideCategories = [], onClose, onSaved,
}) {
  const linenOn = usePlugin(LINEN);
  const websiteOn = usePlugin(WEBSITE_BOOKING);
  const hourlyOn = usePlugin(HOURLY_RESOURCES);
  const [hourlyResources, setHourlyResources] = useState([]);
  const { showError } = useToast();
  const [form, setFormState] = useState(null);
  const [saved, setSaved] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const propertiesRef = useRef(properties);
  propertiesRef.current = properties;

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setServerErrors({});
    setLoadError(false);
    if (optionId == null) {
      const fresh = {
        ...emptyOptionForm({ propertyIds: propertiesRef.current.map((p) => Number(p.id)), category: initialCategory }),
        stayWide: stayWideCategories.includes(String(initialCategory || '').trim()),
      };
      setFormState(fresh);
      setSaved(JSON.stringify(fresh));
      return undefined;
    }
    setFormState(null);
    catalogueApi.getOption(optionId)
      .then((item) => {
        if (cancelled) return;
        const loaded = formFromOption(item);
        setFormState(loaded);
        setSaved(JSON.stringify(loaded));
      })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [open, optionId, initialCategory, attempt]);

  // « Horaires du » (rule 3): the hourly resources whose clock an option priced by moment can follow.
  const wantsClock = Boolean(form) && Boolean(form.momentPricing) && momentPricingOffered(form);
  useEffect(() => {
    if (!open || !hourlyOn || !wantsClock) return undefined;
    let cancelled = false;
    catalogueApi.getResources()
      .then((list) => { if (!cancelled) setHourlyResources((Array.isArray(list) ? list : []).filter((r) => r.priceType === 'per_hour')); })
      .catch(() => { if (!cancelled) setHourlyResources([]); });
    return () => { cancelled = true; };
  }, [open, hourlyOn, wantsClock]);

  const setForm = (next) => { setServerErrors({}); setFormState(next); };
  const clientErrors = useMemo(() => (form ? validateOptionForm(form) : {}), [form]);
  const plugins = usePluginFields('options.fields', form);
  const vatClasses = useExternalVatRates(open);
  const sellability = useOutsideSellability(open && Boolean(form), 'option', { ...(form || {}), id: optionId });
  const coreDirty = Boolean(form) && JSON.stringify(form) !== saved;
  const dirty = coreDirty || plugins.dirty;
  // A pristine form shows no error (a new option does not open on « Nom requis »): they appear once it is edited.
  const errors = coreDirty ? { ...clientErrors, ...serverErrors } : serverErrors;
  const errorFields = Object.keys(errors);

  const handleSave = async () => {
    if (!form || errorFields.length > 0) return false;
    setSaving(true);
    try {
      // « Horaires du » shows the only hourly resource when none is chosen: what is shown is what is saved.
      const payload = optionPayload(form.momentPricing && momentPricingOffered(form) && isBlank(form.momentClockResourceId) && hourlyResources.length === 1
        ? { ...form, momentClockResourceId: String(hourlyResources[0].id) } : form);
      if (optionId == null) {
        const created = await catalogueApi.createOption(payload);
        onSaved({ id: created.id, isNew: true });
        return true;
      }
      if (coreDirty) {
        await catalogueApi.updateOption(optionId, payload);
        setSaved(JSON.stringify(form));
      }
      await plugins.saveAll(optionId);
      onSaved({ id: optionId, isNew: false });
      return true;
    } catch (err) {
      if (err.status === 422 && Array.isArray(err.details)) {
        setServerErrors(Object.fromEntries(err.details.map((d) => [d.field, d.message])));
      } else {
        showError(err.message || TEXTS.saveFailed);
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const hasError = (section) => errorFields.some((field) => sectionOfField(field) === section);
  const percent = form && form.priceType === 'percent_of_stay';
  const byMoment = Boolean(form) && Boolean(form.momentPricing) && momentPricingOffered(form);
  const priced = form && hasPropertyPrice(form.priceType) && form.priceType !== 'free' && !byMoment;
  const proposedIds = form ? form.propertyIds : [];
  const everyOverrides = Boolean(form) && priced && proposedIds.length > 0
    && proposedIds.every((pid) => !isBlank((form.propertyPrices || {})[pid]));

  const sections = form ? [
    { id: 'general', label: 'Général', hasError: hasError('general') },
    { id: 'prices', label: 'Logements et prix', hasError: hasError('prices') },
    ...(!form.autoOptionType ? [{ id: 'planning', label: 'Planning' }] : []),
    { id: 'visibility', label: 'Visibilité' },
    { id: 'external', label: 'Vente hors séjour', hasError: hasError('external') },
    ...(form.autoOptionType === 'breakfast' ? [{ id: 'breakfast', label: 'Petit-déjeuner' }] : []),
    ...(linenOn && form.countsAsBathMat ? [{ id: 'bathmat', label: 'Tapis de bain' }] : []),
    ...(form.isCancellationInsurance ? [{ id: 'insurance', label: 'Assurance' }] : []),
    ...(linenOn ? [{ id: 'linen', label: 'Linge', hasError: hasError('linen') }] : []),
    ...plugins.sections.map((c) => ({ id: `plugin-${c.pluginId}-${c.key}`, label: c.section.title })),
  ] : [];

  const visibilityHelp = () => {
    if (form.displayToClient) return '';
    const hidden = `absente de la fiche, des e-mails, du devis${websiteOn ? ' et du site' : ''}`;
    if (linenOn && (form.countsAsBedLinen || form.countsAsBathroomLinen || form.countsAsBathMat)) {
      return `Interne : ${hidden}, toujours comptée dans le linge.`;
    }
    if (form.showsPlanningCard || form.autoOptionType === 'breakfast') return `Interne : ${hidden}, toujours sur le planning.`;
    return `Interne : ${hidden}.`;
  };

  let title = TEXTS.newOptionTitle;
  if (optionId != null) title = (form && form.title) || TEXTS.optionFallbackTitle;
  else if (form && form.title) title = form.title;

  let body;
  if (loadError) {
    body = <Box sx={{ pt: 2 }}><ErrorAlert onRetry={() => setAttempt((n) => n + 1)} /></Box>;
  } else if (!form) {
    body = <LoadingState variant="skeleton" rows={5} />;
  } else {
    body = (
      <>
        <SidePanelSection id="general" title="Général">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <TextField
              label="Nom"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              error={Boolean(errors.title)}
              helperText={errors.title || undefined}
              required
              fullWidth
              autoFocus={optionId == null}
              slotProps={{ htmlInput: { maxLength: 120 } }}
            />
            <TextField
              label="Description"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              fullWidth
              multiline
              minRows={2}
            />
            <CategoryField form={form} setForm={setForm} suggestions={categories} stayWideCategories={stayWideCategories} isNew={optionId == null} />
          </Box>
        </SidePanelSection>

        <SidePanelSection id="prices" title="Logements et prix">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mb: 2 }}>
            <FormControl fullWidth>
              <InputLabel id="option-price-type">Type de prix</InputLabel>
              <Select
                labelId="option-price-type"
                label="Type de prix"
                value={form.priceType || 'per_stay'}
                onChange={(e) => setForm({ ...form, priceType: e.target.value })}
              >
                {OPTION_PRICE_TYPES.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
              </Select>
            </FormControl>
            {momentPricingOffered(form) && (
              <Box>
                <FormControlLabel
                  control={<Switch checked={byMoment} onChange={(e) => {
                    // Turning the switch on starts the four prices from the base price, never from four empty refusals.
                    const startFromBase = e.target.checked && Object.values(form.momentPrices || {}).every(isBlank) && !isBlank(form.price);
                    setForm({
                      ...form,
                      momentPricing: e.target.checked,
                      ...(startFromBase ? { momentPrices: Object.fromEntries(Object.keys(form.momentPrices).map((cell) => [cell, form.price])) } : {}),
                    });
                  }} />}
                  label="Prix selon le moment"
                />
                {errors.momentPricing
                  ? <FormHelperText error sx={{ mt: 0 }}>{errors.momentPricing}</FormHelperText>
                  : <FormHelperText sx={{ mt: 0 }}>Quatre prix : journée ou soirée, semaine ou week-end. Les prix par logement ne s’appliquent plus.</FormHelperText>}
              </Box>
            )}
            {byMoment && (
              <>
                <MomentPriceGrid
                  value={form.momentPrices}
                  onChange={(cell, text) => setForm({ ...form, momentPrices: { ...form.momentPrices, [cell]: text } })}
                  errors={Object.fromEntries(Object.keys(form.momentPrices).map((cell) => [cell, errors[`momentPrices.${cell}`]]).filter(([, message]) => message))}
                  unit={`€ ${UNIT_BY_PRICE_TYPE[form.priceType] || ''}`.trim()}
                />
                {hourlyResources.length > 0 && (
                  <FormControl sx={{ maxWidth: 320 }} error={Boolean(errors.momentClockResourceId)}>
                    <InputLabel id="option-moment-clock">Horaires du</InputLabel>
                    <Select
                      labelId="option-moment-clock"
                      label="Horaires du"
                      value={form.momentClockResourceId || (hourlyResources.length === 1 ? String(hourlyResources[0].id) : '')}
                      onChange={(e) => setForm({ ...form, momentClockResourceId: e.target.value })}
                    >
                      {hourlyResources.length > 1 && <MenuItem value="">Aucune ressource</MenuItem>}
                      {hourlyResources.map((r) => <MenuItem key={r.id} value={String(r.id)}>{r.name}</MenuItem>)}
                    </Select>
                    <FormHelperText>{errors.momentClockResourceId || 'Le début de la soirée et le week-end suivent cette ressource.'}</FormHelperText>
                  </FormControl>
                )}
              </>
            )}
            {priced && (
              <Box>
                <TextField
                  label={percent ? 'Pourcentage de base' : 'Prix de base'}
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                  error={Boolean(errors.price)}
                  helperText={errors.price || undefined}
                  sx={{ maxWidth: 240 }}
                  slotProps={{
                    htmlInput: { inputMode: 'decimal', style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } },
                    input: { endAdornment: <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap', ml: 1 }}>{percent ? '% du séjour' : `€ ${UNIT_BY_PRICE_TYPE[form.priceType] || ''}`}</Typography> },
                  }}
                />
                <FormHelperText>
                  {everyOverrides
                    ? 'Chaque logement a son propre prix : le prix de base ne s’applique nulle part.'
                    : 'Repris par les logements dont la case prix est vide.'}
                </FormHelperText>
                {percent && (
                  <FormHelperText>
                    Pourcentage du montant hébergement du séjour (nuits et supplément voyageurs, hors options, ressources et taxe de séjour).
                  </FormHelperText>
                )}
              </Box>
            )}
          </Box>
          <OptionPropertyTable form={form} setForm={setForm} properties={properties} errors={errors} />
          {Number(form.autoEnabled) !== 1 && (
            <FormHelperText sx={{ mt: 1 }}>
              « Inclus » : ajoutée d’office aux nouvelles réservations. « Offert » : incluse à 0 €.
            </FormHelperText>
          )}
        </SidePanelSection>

        {!form.autoOptionType && (
          <SidePanelSection id="planning" title="Planning">
            <PlanningCardSection form={form} setForm={setForm} />
            <FormControlLabel
              control={<Switch checked={Boolean(form.purchaseReminder)} onChange={(e) => setForm({ ...form, purchaseReminder: e.target.checked })} />}
              label="Rappel d'achat 2 jours avant"
            />
            <FormHelperText sx={{ mt: 0 }}>Notification à 09:00, deux jours avant le repas, la séance ou l'arrivée.</FormHelperText>
          </SidePanelSection>
        )}

        <SidePanelSection id="visibility" title="Visibilité">
          <FormControlLabel
            control={<Switch checked={Boolean(form.displayToClient)} onChange={(e) => setForm({ ...form, displayToClient: e.target.checked })} />}
            label="Visible du client"
          />
          {visibilityHelp() && <FormHelperText sx={{ mt: 0 }}>{visibilityHelp()}</FormHelperText>}
        </SidePanelSection>

        <SidePanelSection id="external" title="Vente hors séjour">
          <ExternalSaleFields
            value={form}
            onChange={(patch) => setForm({ ...form, ...patch })}
            classes={vatClasses}
            defaultClass="options"
            errors={errors}
            sellability={sellability}
          />
        </SidePanelSection>

        {form.autoOptionType === 'breakfast' && (
          <SidePanelSection id="breakfast" title="Petit-déjeuner">
            <BreakfastTimeField form={form} setForm={setForm} />
          </SidePanelSection>
        )}

        {linenOn && form.countsAsBathMat && (
          <SidePanelSection id="bathmat" title="Tapis de bain">
            <BathMatPerPropertyField form={form} setForm={setForm} properties={properties} />
          </SidePanelSection>
        )}

        {form.isCancellationInsurance && (
          <SidePanelSection id="insurance" title="Assurance">
            <FormHelperText sx={{ m: 0 }}>Assurance annulation : proposée seulement avec un tarif supérieur à 0.</FormHelperText>
          </SidePanelSection>
        )}

        {linenOn && (
          <SidePanelSection id="linen" title="Linge">
            {form.countsAsBedLinen && <BedLinenIncludesFields form={form} setForm={setForm} />}
            {form.countsAsBathroomLinen && <BathroomTowelCountsFields form={form} setForm={setForm} />}
            {(form.countsAsBedLinen || form.countsAsBathroomLinen) && <OptionPropertyDefaultsMirror optionId={optionId} form={form} />}
            <Box>
              <FormControlLabel
                control={<Switch checked={Boolean(form.countsAsBathrobe)} onChange={(e) => setForm({ ...form, countsAsBathrobe: e.target.checked })} />}
                label="Peignoir"
              />
              {errors.countsAsBathrobe
                ? <FormHelperText error sx={{ mt: 0 }}>{errors.countsAsBathrobe}</FormHelperText>
                : <FormHelperText sx={{ mt: 0 }}>Un seul article : proposé comme le linge de toilette, suivi en blanchisserie et en stock.</FormHelperText>}
            </Box>
          </SidePanelSection>
        )}

        {plugins.sections.map((c) => (
          <SidePanelSection key={`${c.pluginId}:${c.key}`} id={`plugin-${c.pluginId}-${c.key}`} title={c.section.title}>
            <Contribution pluginId={c.pluginId}>
              <c.Component kind="option" itemId={optionId} draft={form} {...plugins.bind(c)} />
            </Contribution>
          </SidePanelSection>
        ))}
      </>
    );
  }

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      title={title}
      dirty={dirty}
      saving={saving}
      errorCount={errorFields.length}
      sections={sections}
      onSave={handleSave}
    >
      {body}
    </SidePanel>
  );
}
