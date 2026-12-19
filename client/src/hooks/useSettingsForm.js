/**
 * useSettingsForm — load / edit / save a subset of `GET|PUT /api/settings`.
 *
 * Each settings page owns a few groups of the settings payload (specs/settings/settings-rationalization.md
 * rule 4: one Save per page, touching only its own fields). This hook holds the draft of those
 * groups, sends only the fields that changed, and wires the shared dirty-form guard.
 *
 * Params:
 *   groups:   string[]  — the payload groups the page edits (e.g. ['company', 'quote'])
 *   navigate: function  — react-router navigate, for the dirty-form guard
 *   staysWithin?: string — a path prefix inside which moves keep the draft and never ask (useDirtyFormGuard)
 *
 * Returns:
 *   loading, loadError, saving, errors, updatedAtLabel, draft, saved
 *   derived — what the server works out of the saved values (`GET /api/settings` › `derived`), read-only captions
 *   isDirty, guardDialogOpen, dismissGuard, confirmLeave  — from useDirtyFormGuard
 *   setField(group, key, value)  — edits the draft and clears the field's server error
 *   save({ afterSettings })      — PUT the changed fields; `afterSettings` runs extra writes (cards
 *                                   with their own endpoint) and can make the page dirty-free
 *   cancel()                     — back to the saved values
 *   replaceSaved(group, key, value) — records a value written by another endpoint (the logos)
 *
 * Secret fields use a draft key whose `undefined` means « keep the stored secret »:
 *   smtp.passwordDraft → smtp.password.
 */
import { useCallback, useEffect, useState } from 'react';
import { settingsApi } from '../services/settingsApi';
import { useToast } from '../components/DialogProvider';
import useDirtyFormGuard from './useDirtyFormGuard';

// Fields the server computes or writes through another endpoint: never sent back.
const READ_ONLY = {
  company: ['logoPath', 'logoDarkPath'],
  smtp: ['passwordSet', 'derived', 'passwordDraft', 'platform'],
  notifications: ['derivedRecipient'],
  emails: ['sequenceStartDate', 'instagramUrl', 'socialNetworks'],
  vat: ['franchise'],
};

// Secret drafts → the payload key the server expects.
const SECRET_DRAFTS = {
  smtp: { draft: 'passwordDraft', payload: 'password' },
};

// Client field → server error key (the server validates by column name).
const ERROR_KEYS = {
  company: {
    name: 'companyName', address: 'companyAddress', position: 'companyPosition', email: 'companyEmail', phone: 'companyPhone',
    siret: 'companySiret', tva: 'companyTva', iban: 'companyIban', bic: 'companyBic', bankName: 'companyBankName',
    arrivalName: 'arrivalName', googlePlaceId: 'arrivalGooglePlaceId', guestContacts: 'guestContacts',
  },
  quote: { footerText: 'quoteFooterText', footerTextEn: 'quoteFooterTextEn', validityDays: 'quoteValidityDays' },
  booking: { horizonMonths: 'bookingHorizonMonths' },
  vat: { rate: 'vatRate', legalMention: 'legalMention', franchiseThreshold: 'vatFranchiseThreshold' },
  accounting: { fiscalYearEndMonth: 'fiscalYearEndMonth', revenueGoals: 'revenueGoals' },
  smtp: {
    host: 'smtpHost', fromEmail: 'smtpFromEmail', fromName: 'smtpFromName', publicUrl: 'publicUrl',
    emailColorPage: 'emailColorPage', emailColorAccent: 'emailColorAccent', emailColorLink: 'emailColorLink',
  },
  notifications: { recipientEmail: 'notificationRecipientEmail' },
  emails: {
    googleReviewUrl: 'googleReviewUrl', socialLinks: 'socialLinks',
  },
};

function pickGroups(settings, groups) {
  const out = {};
  for (const group of groups) {
    const value = { ...((settings && settings[group]) || {}) };
    const secret = SECRET_DRAFTS[group];
    if (secret) value[secret.draft] = undefined;
    // The threshold is edited as a field of its own; the server's block stays read-only.
    if (group === 'vat') value.franchiseThreshold = value.franchise && value.franchise.threshold != null ? value.franchise.threshold : '';
    out[group] = value;
  }
  return out;
}

function buildPayload(draft, saved, groups) {
  const payload = {};
  for (const group of groups) {
    const readOnly = READ_ONLY[group] || [];
    const changed = {};
    for (const key of Object.keys(draft[group] || {})) {
      if (readOnly.includes(key)) continue;
      if (JSON.stringify(draft[group][key]) !== JSON.stringify((saved[group] || {})[key])) {
        changed[key] = draft[group][key];
      }
    }
    const secret = SECRET_DRAFTS[group];
    if (secret && draft[group][secret.draft] !== undefined) changed[secret.payload] = draft[group][secret.draft];
    if (Object.keys(changed).length > 0) payload[group] = changed;
  }
  return payload;
}

export default function useSettingsForm({ groups, navigate, staysWithin }) {
  const { showSuccess, showError } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(() => pickGroups(null, groups));
  const [draft, setDraft] = useState(() => pickGroups(null, groups));
  const [updatedAtLabel, setUpdatedAtLabel] = useState(null);
  const [derived, setDerived] = useState({});
  // Extra dirtiness reported by a card that saves through its own endpoint (Neat).
  const [externalDirty, setExternalDirty] = useState(false);

  const groupsKey = groups.join(',');
  useEffect(() => {
    let mounted = true;
    settingsApi.getSettings()
      .then((data) => {
        if (!mounted) return;
        const shaped = pickGroups(data, groupsKey.split(','));
        setSaved(shaped);
        setDraft(shaped);
        setUpdatedAtLabel(data && data.updatedAtLabel);
        setDerived((data && data.derived) || {});
      })
      .catch(() => { if (mounted) setLoadError(true); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [groupsKey]);

  const guard = useDirtyFormGuard({
    draft: { ...draft, externalDirty },
    saved: { ...saved, externalDirty: false },
    navigate,
    staysWithin,
  });

  const setField = useCallback((group, key, value) => {
    setDraft((prev) => ({ ...prev, [group]: { ...prev[group], [key]: value } }));
    const errorKey = (ERROR_KEYS[group] || {})[key];
    if (errorKey) {
      // A group-valued field (revenueGoals) carries one error per entry, keyed `<column>.<entry>`.
      setErrors((prev) => {
        const stale = Object.keys(prev).filter((k) => k === errorKey || k.startsWith(`${errorKey}.`));
        if (!stale.length) return prev;
        const next = { ...prev };
        stale.forEach((k) => { delete next[k]; });
        return next;
      });
    }
  }, []);

  const save = useCallback(async ({ afterSettings } = {}) => {
    setSaving(true);
    setErrors({});
    const payload = buildPayload(draft, saved, groups);
    try {
      if (Object.keys(payload).length > 0) {
        const updated = await settingsApi.updateSettings(payload);
        // Rule 27 — stays whose tourist tax the new rate would also have moved the price of keep their figures.
        if (updated && updated.vatNotRepriced && updated.vatNotRepriced.length) {
          const n = updated.vatNotRepriced.length;
          showError(n === 1
            ? '1 séjour garde sa taxe de séjour enregistrée : le recalcul changerait aussi le prix.'
            : `${n} séjours gardent leur taxe de séjour enregistrée : le recalcul changerait aussi le prix.`);
        }
        const shaped = pickGroups(updated, groups);
        setSaved(shaped);
        setDraft(shaped);
        setUpdatedAtLabel(updated && updated.updatedAtLabel);
        setDerived((updated && updated.derived) || {});
      }
      if (afterSettings) await afterSettings();
      showSuccess('Paramètres enregistrés.');
      return true;
    } catch (err) {
      if (err && err.errors) {
        setErrors(err.errors);
        showError('Enregistrement refusé : corrigez les champs en rouge.');
      } else {
        showError((err && err.message) || "Impossible d'enregistrer les paramètres.");
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [draft, saved, groups, showSuccess, showError]);

  const cancel = useCallback(() => {
    setDraft(saved);
    setErrors({});
  }, [saved]);

  const replaceSaved = useCallback((group, key, value) => {
    setSaved((prev) => ({ ...prev, [group]: { ...prev[group], [key]: value } }));
    setDraft((prev) => ({ ...prev, [group]: { ...prev[group], [key]: value } }));
  }, []);

  return {
    loading, loadError, saving, errors, updatedAtLabel, draft, saved, derived,
    isDirty: guard.isDirty,
    guardDialogOpen: guard.guardDialogOpen,
    dismissGuard: guard.dismissGuard,
    confirmLeave: guard.confirmLeave,
    setField, save, cancel, replaceSaved, setExternalDirty,
  };
}

export const __test = { buildPayload, pickGroups };
