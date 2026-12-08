import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '@/api/client';
import AuthLayout from '@/components/AuthLayout';
import { Alert, buttonClasses, Spinner } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useConfig } from '@/hooks/useConfig';
import { describeAuthError } from './authShared';
import { CLOSED_MESSAGE, afterSignIn } from './Login';
import { APP_NAME } from '@/brand';

/** Reads `#token=…` and removes it from the address bar at once, so it is not kept in history or shared. */
function takeToken(): string | null {
  const m = /(?:^#|&)token=([A-Za-z0-9_-]{1,128})(?:&|$)/.exec(window.location.hash);
  if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  return m?.[1] ?? null;
}

/** The token of this page load: read once, so a second render (StrictMode) does not spend it again. */
let taken: { href: string; token: string | null } | null = null;

/**
 * /login/link (CR-1.2): the emailed sign-in link. The token is in the fragment (never sent to a server log or in a
 * Referer); it is taken out of the address bar, then verified once.
 */
export default function LoginLink() {
  const config = useConfig();
  const { verify } = useAuth();
  const navigate = useNavigate();
  // Read once per page load, before the first paint, and taken out of the address bar.
  const [token] = useState<string | null>(() => {
    if (!taken || taken.href !== window.location.href)
      taken = { href: window.location.href, token: takeToken() };
    const t = taken.token;
    taken.token = null;
    return t;
  });
  const [error, setError] = useState<string | undefined>(
    token ? undefined : 'This sign-in link is not complete. Ask for a new one.',
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    verify({ token })
      .then(async (res) => navigate(await afterSignIn(res, '/'), { replace: true }))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'CODE_INVALID')
          setError('This sign-in link has expired or was already used. Ask for a new one.');
        else if (err instanceof ApiError && err.code === 'REGISTRATION_CLOSED') setError(CLOSED_MESSAGE);
        else setError(describeAuthError(err).banner ?? 'Something went wrong. Try again.');
      });
  }, [token, verify, navigate]);

  return (
    <AuthLayout appName={config.data?.appName ?? APP_NAME} title="Signing you in">
      {error ? (
        <div className="space-y-4">
          <Alert tone="error">{error}</Alert>
          <Link to="/login" className={buttonClasses({ variant: 'primary' })}>
            Sign in with email
          </Link>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-ds-muted">
          <Spinner label="Checking your sign-in link" />
          Checking your sign-in link…
        </p>
      )}
    </AuthLayout>
  );
}
