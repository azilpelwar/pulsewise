import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthLayout from '@/components/AuthLayout';
import { Alert, Button, Input, NarrowShell, SkeletonCard } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useConfig } from '@/hooks/useConfig';
import { describeAuthError, focusFirstInvalid, validate, type FieldErrors } from './authShared';

const linkClass = 'font-medium text-ds-accent-text underline-offset-4 hover:underline';

/** UI-1 Register. The invite field shows only in `invite` mode; `closed` shows a message and no form. */
export default function Register() {
  const config = useConfig();
  const { register, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  // Already signed in (not mid-submit, where onSubmit goes to onboarding): nothing to do here.
  if (isAuthenticated && !submitting) return <Navigate to="/" replace />;

  if (config.isPending) {
    return (
      <NarrowShell>
        <SkeletonCard label="Loading registration" />
      </NarrowShell>
    );
  }
  if (config.isError) {
    return (
      <AuthLayout appName="Health" title="Create account">
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void config.refetch()}>
              Try again
            </Button>
          }
        >
          {config.error.message}
        </Alert>
      </AuthLayout>
    );
  }

  const { appName, registrationMode: mode } = config.data;

  if (mode === 'closed') {
    return (
      <AuthLayout appName={appName} title="Create account">
        <p className="text-[15px] font-medium text-ds-text">Registration is closed</p>
        <p className="mt-6 text-sm text-ds-muted">
          Already have an account?{' '}
          <Link to="/login" className={linkClass}>
            Sign in
          </Link>
        </p>
      </AuthLayout>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setBanner(undefined);
    const invite = mode === 'invite';
    const errors = validate({ email, password, inviteCode: invite ? inviteCode : undefined });
    setFields(errors);
    if (Object.keys(errors).length) {
      focusFirstInvalid(e.currentTarget as HTMLFormElement, errors);
      return;
    }
    setSubmitting(true);
    try {
      await register({
        email: email.trim(),
        password,
        ...(invite ? { inviteCode: inviteCode.trim() } : {}),
      });
    } catch (err) {
      const d = describeAuthError(err);
      setFields(d.fields);
      setBanner(d.banner);
      setSubmitting(false);
      return;
    }
    navigate('/onboarding', { replace: true });
  }

  return (
    <AuthLayout
      appName={appName}
      title="Create account"
      description="A few details and you can plan your first workout."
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
          autoComplete="new-password"
          hint="8 to 128 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
        />
        {mode === 'invite' && (
          <Input
            label="Invite code"
            type="text"
            name="inviteCode"
            autoComplete="off"
            autoCapitalize="characters"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            error={fields.inviteCode}
          />
        )}
        <Button type="submit" loading={submitting} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-6 text-sm text-ds-muted">
        Already have an account?{' '}
        <Link to="/login" className={linkClass}>
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
