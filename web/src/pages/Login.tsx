import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import AuthLayout from '@/components/AuthLayout';
import { Alert, Button, Input, NarrowShell, SkeletonCard } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useConfig } from '@/hooks/useConfig';
import {
  describeAuthError,
  focusFirstInvalid,
  safeReturnPath,
  validate,
  type FieldErrors,
} from './authShared';

/** UI-1 Login. After sign-in: /onboarding until it is complete, else the page the visitor came from, else /. */
export default function Login() {
  const config = useConfig();
  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const from = safeReturnPath((useLocation().state as { from?: unknown } | null)?.from);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  // Already signed in (not mid-submit, where onSubmit picks the target): nothing to do here.
  if (isAuthenticated && !submitting) return <Navigate to="/" replace />;

  if (config.isPending) {
    return (
      <NarrowShell>
        <SkeletonCard label="Loading sign in" />
      </NarrowShell>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setBanner(undefined);
    const errors = validate({ email, password });
    setFields(errors);
    if (Object.keys(errors).length) {
      focusFirstInvalid(e.currentTarget as HTMLFormElement, errors);
      return;
    }
    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
    } catch (err) {
      const d = describeAuthError(err);
      setFields(d.fields);
      setBanner(d.banner);
      setSubmitting(false);
      return;
    }
    let target = '/onboarding';
    try {
      const profile = await api.getProfile();
      if (profile.onboardingComplete) target = from;
    } catch {
      // Could not read the profile: onboarding skips itself for complete users (UI-2).
    }
    navigate(target, { replace: true });
  }

  return (
    <AuthLayout
      appName={config.data?.appName ?? 'Health'}
      title="Sign in"
      description="Welcome back. Sign in to see today's workout."
    >
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        {banner && <Alert tone="error">{banner}</Alert>}
        <Input
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fields.email}
        />
        <Input
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
        />
        <Button type="submit" loading={submitting} className="w-full">
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-sm text-ds-muted">
        New here?{' '}
        <Link to="/register" className="font-medium text-ds-accent-text underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
