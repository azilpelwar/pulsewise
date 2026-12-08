import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { ApiError, api } from '@/api/client';
import type { EmailVerifyResponse } from '@/api/types';
import AuthLayout from '@/components/AuthLayout';
import { Alert, Button, Input, NarrowShell, SkeletonCard } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useConfig } from '@/hooks/useConfig';
import { describeAuthError, emailSchema, inviteSchema, safeReturnPath } from './authShared';
import { APP_NAME } from '@/brand';

const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code from the email');
const linkClass = 'font-medium text-ds-accent-text underline-offset-4 hover:underline';

export const CODE_WRONG = 'That code is not right. Check the email or ask for a new code.';
export const CLOSED_MESSAGE = 'New accounts are closed. You can still sign in with an existing account.';

/** Where to go after a sign-in: onboarding until the profile is complete, else where the visitor came from. */
export async function afterSignIn(res: EmailVerifyResponse, from: string): Promise<string> {
  if (res.created) return '/onboarding';
  try {
    const profile = await api.getProfile();
    return profile.onboardingComplete ? from : '/onboarding';
  } catch {
    return from; // onboarding sends incomplete users on by itself (UI-2)
  }
}

/**
 * UI-1 Sign in (CR-1.2): email → "Check your email" → the 6-digit code. One flow signs in or creates the account; no
 * passwords. Invite mode shows an invite code field (used only when the email has no account yet).
 */
export default function Login() {
  const config = useConfig();
  const { startEmail, verify, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const from = safeReturnPath((useLocation().state as { from?: unknown } | null)?.from);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ email?: string; inviteCode?: string; code?: string }>({});
  const [banner, setBanner] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const focusCode = () => document.getElementById('login-code')?.focus();
  // The code field takes focus once the code step is on screen (after React has rendered it).
  useEffect(() => {
    if (step === 'code') focusCode();
  }, [step]);

  // Already signed in (not mid-submit, where onSubmit picks the target): nothing to do here.
  if (isAuthenticated && !submitting) return <Navigate to="/" replace />;

  if (config.isPending) {
    return (
      <NarrowShell>
        <SkeletonCard label="Loading sign in" />
      </NarrowShell>
    );
  }
  const invite = config.data?.registrationMode === 'invite';

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (busy.current) return;
    setBanner(undefined);
    setInfo(undefined);
    const next: typeof errors = {};
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) next.email = parsed.error.issues[0]?.message;
    const inviteGiven = invite && inviteCode.trim() !== '';
    if (inviteGiven) {
      const i = inviteSchema.safeParse(inviteCode);
      if (!i.success) next.inviteCode = i.error.issues[0]?.message;
    }
    setErrors(next);
    if (next.email || next.inviteCode) {
      (e?.currentTarget as HTMLFormElement | undefined)
        ?.querySelector<HTMLInputElement>(next.email ? 'input[name="email"]' : 'input[name="inviteCode"]')
        ?.focus();
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      await startEmail({ email: email.trim(), ...(inviteGiven ? { inviteCode: inviteCode.trim() } : {}) });
      setStep('code');
      setCode('');
      if (e === undefined) {
        setInfo('We sent a new code.');
        focusCode();
      }
    } catch (err) {
      const d = describeAuthError(err);
      setErrors({ email: d.fields.email, inviteCode: d.fields.inviteCode });
      setBanner(d.banner);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    setBanner(undefined);
    setInfo(undefined);
    const parsed = codeSchema.safeParse(code);
    if (!parsed.success) {
      setErrors({ code: parsed.error.issues[0]?.message });
      focusCode();
      return;
    }
    setErrors({});
    busy.current = true;
    setSubmitting(true);
    let res: EmailVerifyResponse;
    try {
      res = await verify({ email: email.trim(), code: parsed.data });
    } catch (err) {
      busy.current = false;
      setSubmitting(false);
      if (err instanceof ApiError && err.code === 'CODE_INVALID') {
        setErrors({ code: CODE_WRONG });
        focusCode();
      } else if (err instanceof ApiError && err.code === 'REGISTRATION_CLOSED') setBanner(CLOSED_MESSAGE);
      else if (err instanceof ApiError && err.code.startsWith('INVITE_'))
        setBanner(`${describeAuthError(err).banner}. Use another email to enter one.`);
      else setBanner(describeAuthError(err).banner);
      return;
    }
    navigate(await afterSignIn(res, from), { replace: true });
  }

  const appName = config.data?.appName ?? APP_NAME;

  if (step === 'code') {
    return (
      <AuthLayout
        appName={appName}
        title="Check your email"
        description={`We sent a 6-digit code and a sign-in link to ${email.trim()}. They work for 10 minutes.`}
      >
        <form onSubmit={(e) => void confirm(e)} noValidate className="space-y-4">
          {banner && <Alert tone="error">{banner}</Alert>}
          {info && <Alert tone="success">{info}</Alert>}
          <Input
            id="login-code"
            label="6-digit code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            error={errors.code}
          />
          <Button type="submit" loading={submitting} className="w-full">
            Sign in
          </Button>
        </form>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm text-ds-muted">
          <button type="button" className={linkClass} onClick={() => void send()} disabled={submitting}>
            Send a new code
          </button>
          <button
            type="button"
            className={linkClass}
            onClick={() => {
              setStep('email');
              setErrors({});
              setBanner(undefined);
            }}
          >
            Use another email
          </button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      appName={appName}
      title="Sign in"
      description="Sign in with your email to keep your plan and history. No password: we email you a code."
    >
      <form onSubmit={(e) => void send(e)} noValidate className="space-y-4">
        {banner && <Alert tone="error">{banner}</Alert>}
        <Input
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        {invite && (
          <Input
            label="Invite code"
            name="inviteCode"
            autoComplete="off"
            hint="Only needed for a new account."
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            error={errors.inviteCode}
          />
        )}
        <Button type="submit" loading={submitting} className="w-full">
          Email me a code
        </Button>
      </form>
      <p className="mt-6 text-sm text-ds-muted">
        Just want to exercise?{' '}
        <Link to="/start" className={linkClass}>
          Continue without signing in
        </Link>
      </p>
    </AuthLayout>
  );
}
