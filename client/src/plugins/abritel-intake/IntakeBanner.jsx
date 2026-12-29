/**
 * IntakeBanner — what the Abritel booking mail did to this fiche (specs/platforms/abritel-mail-intake.md rule 8), at the
 * top of the reservation page (slot `reservation.banners`).
 *
 * States, all decided server-side: `applied` (dismissible), `proposed` (the fiche was already edited, or the sender is
 * not authenticated, with the server's `senderIssue` saying why: Appliquer / Ignorer), `error`. Renders nothing otherwise.
 *
 * Props:
 *   reservationId          number
 *   onReservationChanged   () => void   the fiche reloads after the server wrote it
 */
import React, { useCallback, useEffect, useState } from 'react';
import { api, IntakeBanner as Banner } from '../sdk';

export default function IntakeBanner({ reservationId, onReservationChanged }) {
  const [intake, setIntake] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.getAbritelIntakeForReservation(reservationId)
      .then((r) => setIntake(r && r.intake))
      .catch(() => setIntake(null));
  }, [reservationId]);

  useEffect(() => { load(); }, [load]);

  const run = async (action, reloadFiche) => {
    setBusy(true);
    setError('');
    try {
      await action();
      if (reloadFiche && onReservationChanged) onReservationChanged();
      load();
    } catch (err) {
      setError(err.message || 'Échec');
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => run(() => api.dismissAbritelIntake(intake.id), false);

  if (!intake || !['applied', 'proposed', 'error'].includes(intake.status)) return null;

  const mail = `e-mail Abritel du ${intake.receivedLabel}`;

  if (intake.status === 'applied') {
    return (
      <Banner severity="success" onClose={dismiss} busy={busy} notes={[intake.emailMissing ? 'E-mail du voyageur absent du mail : à saisir.' : null]}>
        Rempli depuis l’{mail}.
      </Banner>
    );
  }

  if (intake.status === 'error') {
    return <Banner severity="error" onClose={dismiss} busy={busy}>L’{mail} n’a pas pu être appliqué : {intake.error}</Banner>;
  }

  return (
    <Banner
      severity={intake.senderUnverified ? 'warning' : 'info'}
      title={intake.senderIssue ? intake.senderIssue.title : undefined}
      notes={[intake.reason]}
      busy={busy}
      error={error}
      actions={[
        { key: 'apply', label: 'Appliquer', variant: 'contained', onClick: () => run(() => api.applyAbritelIntake(intake.id), true) },
        { key: 'ignore', label: 'Ignorer', onClick: dismiss },
      ]}
    >
      {intake.senderIssue
        ? intake.senderIssue.text
        : `L’${mail} (réservation ${intake.bookingNumber}) concerne cette fiche${intake.reason ? '.' : ', déjà modifiée à la main.'}`}
    </Banner>
  );
}
