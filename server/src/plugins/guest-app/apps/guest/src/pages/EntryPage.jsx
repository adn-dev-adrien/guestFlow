/**
 * `/s/:token` (the stay link, rule 1), `/b/:token` (the link of an outside bath booking, specs/guest-app/guest-app-bath-session-access.md rule 2), `/l/:code` (the lodging poster, rule 3) and `/d/:token` (the demo link, demo mode rule 1): open the session, keep
 * what opened it on the device, and go home — the address bar forgets the token at once. Without network the
 * page stays, says so and offers « Réessayer »: the link is kept, nothing is lost.
 *
 * `/a/:code` (a platform's confirmation code, specs/platforms/airbnb-scheduled-messages.md rule 1) swaps the code for the stay's own link, then opens it: « Ce code n'est pas reconnu » or
 * « Votre séjour se prépare » (rule 3, with « Réessayer ») when the server cannot.
 *
 * `/s/:token?ouvrir=venir` (the J-2 e-mail's route link, specs/guest-app/guest-app-come-to-estate.md rule 18) goes home in the router's state with `open: 'venir'`, so the
 * home shows its « Venir au domaine » card; any other value is ignored and nothing else opens by itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import Photo from '../components/Photo';
import ErrorAlert from '../components/ErrorAlert';
import { api } from '../services/api';
import { useSession } from '../hooks/useSession';
import { StayPendingScreen, UnknownCodeScreen } from './GateScreens';
import { useT } from '../i18n';

export default function EntryPage({ kind }) {
  const t = useT();
  const navigate = useNavigate();
  const params = useParams();
  const [query] = useSearchParams();
  const { enter } = useSession();
  const started = useRef(false);
  const [offline, setOffline] = useState(null);
  const [name, setName] = useState(null);
  useEffect(() => { api.establishmentName().then(setName); }, []);

  const onCard = kind === 'stay' && query.get('ouvrir') === 'venir';

  const [refused, setRefused] = useState(null);

  const open = useCallback(() => {
    setOffline(null);
    setRefused(null);
    if (kind === 'code') {
      api.stayCode(params.code.toUpperCase()).then(({ stayToken }) => navigate(`/s/${stayToken}`, { replace: true }), (err) => {
        if (err.code === 'STAY_PENDING') setRefused('pending');
        else if (err.code === 'CODE_NOT_FOUND') setRefused('unknown');
        else setOffline(err);
      });
      return;
    }
    const how = kind === 'stay' ? { stayToken: params.token } : kind === 'session' ? { sessionToken: params.token } : kind === 'demo' ? { demoToken: params.token } : { lodgingCode: params.code };
    enter(how).then(({ error }) => {
      if (error && error.code === 'NETWORK') setOffline(error);
      else navigate('/', { replace: true, state: onCard ? { open: 'venir' } : null });
    });
  }, [kind, params.token, params.code, onCard, enter, navigate]);

  useEffect(() => {
    if (started.current || kind === 'none') return;
    started.current = true;
    open();
  }, [kind, open]);

  if (refused === 'pending') return <StayPendingScreen onRetry={open} />;
  if (refused === 'unknown') return <UnknownCodeScreen />;
  return (
    <div className="scroll">
      <Photo src={null} scrim className="hero">
        <div className="hero-in">{name ? <p className="eb">{name}</p> : null}<h1>{t('opening.title')}</h1></div>
      </Photo>
      {offline ? (
        <div className="pad" style={{ paddingTop: 24 }}><ErrorAlert error={offline} onRetry={open} /></div>
      ) : (
        <div className="done" style={{ paddingTop: 40 }}><div className="spin" role="status" aria-label={t('common.loading')} /></div>
      )}
    </div>
  );
}
