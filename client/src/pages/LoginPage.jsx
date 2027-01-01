import React, { useEffect, useRef, useState } from 'react';
import { Box, TextField, Button, Alert, Stack, CircularProgress, Link } from '@mui/material';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import PasswordField from '../components/PasswordField';
import AuthCard from '../components/AuthCard';
import SecondFactorForm from '../components/SecondFactorForm';
import { useAuth } from '../hooks/useAuth';
import { settingsApi } from '../services/settingsApi';

/**
 * Pre-auth login screen. Shown by the AuthGate when there is no session.
 * On success, AuthContext updates and the app (or the forced password-change screen) renders.
 *
 * Reads ?reason=password-changed once after a forced first-login change
 * (specs/hosting/admin-account-management.md §3.3 rule 15) and shows a green success Alert. The query
 * param is cleared after rendering so a refresh doesn't re-show it. `?reason=support-link` says a
 * support sign-in link was refused (specs/hosting/hosting-h2-account-security.md rule 14).
 *
 * `?login_hint=<email>` comes from the shared login page: the email is filled in and the focus goes
 * to the password (specs/hosting/control-plane-plans-and-access.md rule 24).
 *
 * An account with a second step gets it after the password (specs/hosting/hosting-h2-account-security.md
 * rule 7); « Mot de passe oublié ? » shows when the instance can send the link (rule 5).
 */
const REASONS = {
  'password-changed': { severity: 'success', text: 'Mot de passe modifié. Connexion avec le nouveau mot de passe.' },
  'support-link': { severity: 'error', text: 'Lien support invalide ou expiré.' },
};

export default function LoginPage() {
  const { login } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const loginHint = searchParams.get('login_hint') || '';
  const [email, setEmail] = useState(loginHint);
  const passwordRef = useRef(null);
  // A hint that arrives after the first render (the forced password change leaves for this page) still
  // fills the email and puts the focus on the password.
  useEffect(() => {
    if (!loginHint) return;
    setEmail(loginHint);
    if (passwordRef.current) passwordRef.current.focus();
  }, [loginHint]);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [step, setStep] = useState(null);
  const [forgotAvailable, setForgotAvailable] = useState(false);
  const [demoAccount, setDemoAccount] = useState(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    const reason = REASONS[searchParams.get('reason')];
    if (reason) {
      setNotice(reason);
      // Strip the query so refresh doesn't re-fire the notice.
      navigate('/login', { replace: true });
    }
  }, [searchParams, navigate]);

  useEffect(() => {
    let alive = true;
    settingsApi.getAuthOptions()
      .then((o) => {
        if (!alive) return;
        setForgotAvailable(Boolean(o && o.forgotPassword));
        // A public demo publishes its account, filled in (specs/hosting/public-demo-mode.md rule 20).
        const account = o && o.demo ? o.demoCredentials : null;
        if (!account) return;
        setDemoAccount(account);
        setEmail(account.email);
        setPassword(account.password);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await login(email.trim(), password);
      if (result && result.step) {
        setStep(result);
        setBusy(false);
      }
    } catch (err) {
      // specs/hosting/hosting-h2-account-security.md rule 62 — the code mail is limited: the refusal says when.
      if (err?.error === 'RESEND_TOO_SOON' && err.retryInSeconds) setWait(err.retryInSeconds);
      setError(err?.error === 'TOO_MANY_ATTEMPTS'
        ? 'Trop de tentatives. Nouvel essai plus tard.'
        : ['LOCKED', 'RESEND_TOO_SOON', 'TOO_MANY_SENDS'].includes(err?.error) ? err.message : 'Identifiants invalides.');
      setBusy(false);
    }
  };

  if (step) {
    return (
      <AuthCard title="Vérification">
        <SecondFactorForm
          step={step}
          onCancel={(message) => { setStep(null); setPassword(''); setError(message || ''); }}
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard subtitle="Se connecter pour continuer.">
      <Box component="form" onSubmit={submit}>
        <Stack spacing={2}>
          {notice && <Alert severity={notice.severity} onClose={() => setNotice(null)}>{notice.text}</Alert>}
          {demoAccount && (
            <Alert severity="info">
              Compte de démonstration : {demoAccount.email}, mot de passe {demoAccount.password}
            </Alert>
          )}
          {error && <Alert severity="error">{wait > 0 ? `Nouvel envoi du code possible dans ${wait} s.` : error}</Alert>}
          <TextField
            label="E-mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            autoFocus={!loginHint}
            fullWidth
            required
          />
          <PasswordField
            label="Mot de passe"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus={Boolean(loginHint)}
            inputRef={passwordRef}
            fullWidth
            required
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={busy || wait > 0}
            startIcon={busy ? <CircularProgress size={18} color="inherit" /> : null}
          >
            Se connecter
          </Button>
          {forgotAvailable && (
            <Link component={RouterLink} to="/mot-de-passe-oublie" variant="body2" sx={{ textAlign: 'center', py: 1 }}>
              Mot de passe oublié ?
            </Link>
          )}
        </Stack>
      </Box>
    </AuthCard>
  );
}
