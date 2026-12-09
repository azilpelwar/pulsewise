import { TRANSCRIPT_NOTICE } from '@/content/privacy';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { ApiError } from '@/api/client';
import { SAFETY_KEYS, type Profile, type ProfileUpdate, type SafetyAnswers } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  NarrowShell,
  ProgressBar,
  RadioGroup,
  Select,
  SkeletonCard,
} from '@/components/ui';
import { SAFETY_POINTS } from '@/content/safety';
import { useIsGuest } from '@/hooks/useAuth';
import { useAcceptSafety, useCoachStatus, useProfile, useSaveProfile } from '@/hooks/useProfile';
import { safeReturnPath } from './authShared';

type Step = 1 | 2 | 3;
const STEP_TITLES: Record<Step, string> = {
  1: 'Safety notice',
  2: 'Readiness check',
  3: 'Your profile',
};

/** The seven readiness questions (FR-3), keyed like POST /api/me/safety. */
const QUESTIONS: Record<keyof SafetyAnswers, string> = {
  heartCondition: 'Do you have a heart condition?',
  chestPain: 'Do you feel chest pain at rest or during activity?',
  dizziness: 'Do you get dizzy or faint?',
  boneJointProblem: 'Do you have a bone or joint problem that exercise makes worse?',
  bloodPressureMedication: 'Do you take medication for blood pressure?',
  otherReason: 'Do you have any other known reason not to exercise?',
  pregnant: 'Are you currently pregnant?',
};

// Same limits as the API (FR-4, docs/API.md API-4).
const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Enter a display name')
    .max(50, 'Display name must be 50 characters or fewer'),
  experience: z.enum(['beginner', 'returning']),
  goal: z.enum(['general_fitness', 'strength', 'mobility']),
  daysPerWeek: z.number().int().min(2).max(5),
  sessionMinutes: z.number().int().min(15).max(60),
  heightCm: z.number().int().min(120).max(220).nullable(),
  weightKg: z.number().min(35).max(250).nullable(),
});

type ProfileField =
  'displayName' | 'experience' | 'goal' | 'daysPerWeek' | 'sessionMinutes' | 'heightCm' | 'weightKg';
type ProfileErrors = Partial<Record<ProfileField, string>>;
const FIELD_ORDER: ProfileField[] = [
  'displayName',
  'experience',
  'goal',
  'daysPerWeek',
  'sessionMinutes',
  'heightCm',
  'weightKg',
];
const LIMIT_MESSAGES: Record<ProfileField, string> = {
  displayName: 'Enter a display name',
  experience: 'Choose your experience',
  goal: 'Choose a goal',
  daysPerWeek: 'Days per week must be between 2 and 5',
  sessionMinutes: 'Session length must be between 15 and 60 minutes',
  heightCm: 'Height must be between 120 and 220 cm',
  weightKg: 'Weight must be between 35 and 250 kg',
};

interface ProfileForm {
  displayName: string;
  experience: string;
  goal: string;
  daysPerWeek: string;
  sessionMinutes: string;
  heightCm: string;
  weightKg: string;
}

function numberOrNaN(s: string): number {
  return s.trim() === '' ? NaN : Number(s);
}

/** Validates the form; returns the request body or the first message per field. */
function parseProfile(f: ProfileForm): { body: ProfileUpdate } | { errors: ProfileErrors } {
  const result = profileSchema.safeParse({
    displayName: f.displayName,
    experience: f.experience,
    goal: f.goal,
    daysPerWeek: numberOrNaN(f.daysPerWeek),
    sessionMinutes: numberOrNaN(f.sessionMinutes),
    heightCm: f.heightCm.trim() === '' ? null : Number(f.heightCm),
    weightKg: f.weightKg.trim() === '' ? null : Number(f.weightKg),
  });
  if (result.success) return { body: result.data };
  const errors: ProfileErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0] as ProfileField;
    // The name schema carries its own messages; numbers and choices use the limit text.
    errors[key] ??= key === 'displayName' ? issue.message : LIMIT_MESSAGES[key];
  }
  return { errors };
}

function describeError(err: unknown): { banner?: string; fields: ProfileErrors } {
  if (!(err instanceof ApiError)) return { banner: 'Something went wrong. Try again.', fields: {} };
  if (err.code === 'VALIDATION_ERROR') {
    const fields: ProfileErrors = {};
    for (const d of err.details as { path?: string; message?: string }[]) {
      const key = d.path?.replace(/^\//, '') as ProfileField | undefined;
      if (key && FIELD_ORDER.includes(key) && d.message && !fields[key]) fields[key] = d.message;
    }
    return Object.keys(fields).length ? { fields } : { banner: err.message, fields };
  }
  if (err.code === 'CLEARANCE_REQUIRED')
    return { banner: 'Confirm that you have clearance or accept the risk to continue', fields: {} };
  return { banner: err.message, fields: {} };
}

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

function StepButtons({
  onBack,
  next,
  loading,
  disabled,
}: {
  onBack?: () => void;
  next: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
      {onBack ? (
        <Button variant="secondary" onClick={onBack} disabled={loading}>
          Back
        </Button>
      ) : (
        <span />
      )}
      <Button type="submit" loading={loading} disabled={disabled}>
        {next}
      </Button>
    </div>
  );
}

function SafetyNotice({
  accepted,
  setAccepted,
  onNext,
}: {
  accepted: boolean;
  setAccepted: (v: boolean) => void;
  onNext: () => void;
}) {
  const status = useCoachStatus();
  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (accepted && status.data) onNext();
      }}
    >
      <ul className="list-disc space-y-2 pl-5 text-[15px] text-ds-text">
        {SAFETY_POINTS.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      {status.isError ? (
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void status.refetch()}>
              Try again
            </Button>
          }
        >
          {status.error.message}
        </Alert>
      ) : status.isPending ? (
        <p className="text-sm text-ds-muted">Checking how your data is handled…</p>
      ) : (
        <>
          {status.data.sendsDataToProvider && (
            <p className="text-[15px] text-ds-text">
              Your numeric set data (reps, effort, pain answer) is sent to {status.data.label} to plan your
              next set.
            </p>
          )}
          {status.data.sendsTranscriptToProvider && (
            <p className="text-[15px] text-ds-text">{TRANSCRIPT_NOTICE}</p>
          )}
        </>
      )}
      <Checkbox name="accept" label="I understand and accept" checked={accepted} onChange={setAccepted} />
      <StepButtons next="Continue" disabled={!accepted || !status.data} />
    </form>
  );
}

function Readiness({
  answers,
  setAnswers,
  acknowledged,
  setAcknowledged,
  onBack,
  onDone,
}: {
  answers: Partial<SafetyAnswers>;
  setAnswers: (a: Partial<SafetyAnswers>) => void;
  acknowledged: boolean;
  setAcknowledged: (v: boolean) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const accept = useAcceptSafety();
  const guest = useIsGuest();
  const [missing, setMissing] = useState<string[]>([]);
  const [ackError, setAckError] = useState<string>();
  const [banner, setBanner] = useState<string>();
  const anyYes = SAFETY_KEYS.some((k) => answers[k] === true);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (accept.isPending) return;
    setBanner(undefined);
    const unanswered = SAFETY_KEYS.filter((k) => answers[k] === undefined);
    setMissing(unanswered);
    setAckError(undefined);
    const form = e.currentTarget;
    if (unanswered.length) {
      form.querySelector<HTMLInputElement>(`input[name="${unanswered[0]}"]`)?.focus();
      return;
    }
    if (anyYes && !acknowledged) {
      setAckError('Confirm that you have clearance or accept the risk to continue');
      form.querySelector<HTMLInputElement>('input[name="clearance"]')?.focus();
      return;
    }
    try {
      await accept.mutateAsync({
        accepted: true,
        answers: answers as SafetyAnswers,
        clearanceAcknowledged: anyYes && acknowledged,
      });
    } catch (err) {
      setBanner(describeError(err).banner);
      return;
    }
    onDone();
  }

  return (
    <form noValidate className="space-y-5" onSubmit={(e) => void submit(e)}>
      <p className="text-sm text-ds-muted">
        Answer all seven questions.{' '}
        {guest ? 'Your answers stay in this browser.' : 'This stays private to your account.'}
      </p>
      {banner && <Alert tone="error">{banner}</Alert>}
      {missing.length > 0 && <Alert tone="error">Answer all 7 questions</Alert>}
      {SAFETY_KEYS.map((k) => (
        <RadioGroup
          key={k}
          name={k}
          legend={QUESTIONS[k]}
          options={YES_NO}
          value={answers[k] === undefined ? undefined : answers[k] ? 'yes' : 'no'}
          announceError={false}
          onChange={(v) => {
            setAnswers({ ...answers, [k]: v === 'yes' });
            setMissing((m) => m.filter((x) => x !== k));
          }}
          error={missing.includes(k) ? 'Answer yes or no' : undefined}
        />
      ))}
      {anyYes && (
        <div className="space-y-3">
          <Alert tone="error" title="Get clearance from a doctor first">
            Talk to a doctor before you start exercising, and only continue once they say it is fine.
          </Alert>
          <Checkbox
            name="clearance"
            label="I have clearance or accept the risk"
            checked={acknowledged}
            onChange={(v) => {
              setAcknowledged(v);
              setAckError(undefined);
            }}
            error={ackError}
          />
        </div>
      )}
      <StepButtons onBack={onBack} next="Continue" loading={accept.isPending} />
    </form>
  );
}

function ProfileStep({ profile, onBack }: { profile: Profile; onBack: () => void }) {
  const save = useSaveProfile();
  const navigate = useNavigate();
  const [form, setForm] = useState<ProfileForm>({
    displayName: profile.displayName ?? '',
    experience: profile.experience ?? 'beginner',
    goal: profile.goal ?? 'general_fitness',
    daysPerWeek: String(profile.daysPerWeek ?? 3),
    sessionMinutes: String(profile.sessionMinutes ?? 30),
    heightCm: profile.heightCm === null ? '' : String(profile.heightCm),
    weightKg: profile.weightKg === null ? '' : String(profile.weightKg),
  });
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [banner, setBanner] = useState<string>();
  const set = (k: keyof ProfileForm) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  function focusFirst(form: HTMLFormElement, errs: ProfileErrors) {
    const first = FIELD_ORDER.find((k) => errs[k]);
    const el = first ? form.elements.namedItem(first) : null;
    if (el instanceof HTMLElement) el.focus();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (save.isPending) return;
    setBanner(undefined);
    const form_ = e.currentTarget;
    const parsed = parseProfile(form);
    if ('errors' in parsed) {
      setErrors(parsed.errors);
      focusFirst(form_, parsed.errors);
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync(parsed.body);
    } catch (err) {
      const d = describeError(err);
      setErrors(d.fields);
      setBanner(d.banner);
      focusFirst(form_, d.fields);
      return;
    }
    navigate('/', { replace: true });
  }

  return (
    <form noValidate className="space-y-4" onSubmit={(e) => void submit(e)}>
      {banner && <Alert tone="error">{banner}</Alert>}
      <Input
        label="Display name"
        name="displayName"
        autoComplete="nickname"
        value={form.displayName}
        onChange={set('displayName')}
        error={errors.displayName}
      />
      <Select
        label="Experience"
        name="experience"
        value={form.experience}
        onChange={set('experience')}
        options={[
          { value: 'beginner', label: 'Beginner' },
          { value: 'returning', label: 'Returning to exercise' },
        ]}
        error={errors.experience}
      />
      <Select
        label="Goal"
        name="goal"
        value={form.goal}
        onChange={set('goal')}
        options={[
          { value: 'general_fitness', label: 'General fitness' },
          { value: 'strength', label: 'Strength' },
          { value: 'mobility', label: 'Mobility' },
        ]}
        error={errors.goal}
      />
      <Input
        label="Days per week"
        name="daysPerWeek"
        type="number"
        inputMode="numeric"
        hint="2 to 5"
        value={form.daysPerWeek}
        onChange={set('daysPerWeek')}
        error={errors.daysPerWeek}
      />
      <Input
        label="Session length in minutes"
        name="sessionMinutes"
        type="number"
        inputMode="numeric"
        hint="15 to 60"
        value={form.sessionMinutes}
        onChange={set('sessionMinutes')}
        error={errors.sessionMinutes}
      />
      <Input
        label="Height in cm (optional)"
        name="heightCm"
        type="number"
        inputMode="numeric"
        value={form.heightCm}
        onChange={set('heightCm')}
        error={errors.heightCm}
      />
      <Input
        label="Weight in kg (optional)"
        name="weightKg"
        type="number"
        inputMode="decimal"
        step="any"
        value={form.weightKg}
        onChange={set('weightKg')}
        error={errors.weightKg}
      />
      <StepButtons onBack={onBack} next="Finish" loading={save.isPending} />
    </form>
  );
}

/**
 * UI-2 Onboarding: safety notice, readiness questionnaire, profile. Resumes where the profile says (FR-2..FR-4).
 * A guest (CR-1.18) does only the safety notice and the questions, kept in the browser, then goes on to `state.next`
 * (the workout they picked on Today); no profile step.
 */
export default function Onboarding() {
  const profile = useProfile();
  const guest = useIsGuest();
  const navigate = useNavigate();
  const next = safeReturnPath((useLocation().state as { next?: unknown } | null)?.next);
  const steps = guest ? 2 : 3;
  const [step, setStep] = useState<Step | null>(null);
  // Always starts unticked, also when the stored profile says safety was accepted: Back from a resumed step 3
  // shows step 1 unticked.
  const [accepted, setAccepted] = useState(false);
  const [answers, setAnswers] = useState<Partial<SafetyAnswers>>({});
  const [acknowledged, setAcknowledged] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = profile.data !== undefined;

  // Safety already stored (steps 1 and 2 are one POST): resume at the profile.
  const current: Step = step ?? (profile.data?.safetyAcceptedAt ? 3 : 1);

  // Each step's heading takes focus, so a screen reader announces where the user is.
  useEffect(() => {
    if (loaded) heading.current?.focus();
  }, [loaded, current]);

  if (profile.data?.onboardingComplete) return <Navigate to={guest ? next : '/'} replace />;

  if (profile.isPending) {
    return (
      <NarrowShell>
        <SkeletonCard label="Loading onboarding" />
      </NarrowShell>
    );
  }
  if (profile.isError) {
    return (
      <NarrowShell>
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void profile.refetch()}>
              Try again
            </Button>
          }
        >
          {profile.error.message}
        </Alert>
      </NarrowShell>
    );
  }

  return (
    <NarrowShell>
      <Card>
        <h1 className="text-[28px] font-medium tracking-tight text-ds-text sm:text-[30px]">
          {guest ? 'Before you start' : 'Onboarding'}
        </h1>
        <div className="mt-4 space-y-2">
          <p className="text-sm font-medium text-ds-muted">
            Step {current} of {steps}
          </p>
          <ProgressBar
            label="Onboarding progress"
            value={current}
            max={steps}
            valueText={`Step ${current} of ${steps}`}
          />
        </div>
        <h2 ref={heading} tabIndex={-1} className="mt-6 text-xl font-medium text-ds-text focus:outline-none">
          {STEP_TITLES[current]}
        </h2>
        <div className="mt-4">
          {current === 1 && (
            <SafetyNotice accepted={accepted} setAccepted={setAccepted} onNext={() => setStep(2)} />
          )}
          {current === 2 && (
            <Readiness
              answers={answers}
              setAnswers={setAnswers}
              acknowledged={acknowledged}
              setAcknowledged={setAcknowledged}
              onBack={() => setStep(1)}
              onDone={() => (guest ? navigate(next, { replace: true }) : setStep(3))}
            />
          )}
          {current === 3 && <ProfileStep profile={profile.data} onBack={() => setStep(2)} />}
        </div>
      </Card>
    </NarrowShell>
  );
}
