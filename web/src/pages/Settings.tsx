import { TRANSCRIPT_NOTICE } from '@/content/privacy';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { allRules } from '@shared/exercises';
import type { ExerciseDefinition, FormRule } from '@shared/exercises/types';
import { ApiError } from '@/api/client';
import type { CoachStatus, Profile, ProfileSettings, ProfileUpdate } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  DataTable,
  DescriptionList,
  Dialog,
  Input,
  PageShell,
  Range,
  Select,
  SkeletonCard,
  SkeletonRows,
  Toggle,
  type Column,
} from '@/components/ui';
import { SignInPrompt } from '@/components/SignInPrompt';
import { useAuth, useIsGuest } from '@/hooks/useAuth';
import { useLastCoachSource } from '@/hooks/lastCoachSource';
import {
  useCoachStatus,
  useDeleteAccount,
  useExercises,
  useProfile,
  useSaveProfile,
} from '@/hooks/useProfile';
import { describeAuthError } from './authShared';

/** Same limits as PUT /api/me/profile (docs/API.md API-4, FR-4). */
const profileSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter your name').max(50, 'Name must be 50 characters or fewer'),
  experience: z.enum(['beginner', 'returning'], 'Choose your experience'),
  goal: z.enum(['general_fitness', 'strength', 'mobility'], 'Choose a goal'),
  daysPerWeek: z.coerce
    .number()
    .int('Enter a whole number')
    .min(2, 'At least 2 days')
    .max(5, 'At most 5 days'),
  sessionMinutes: z
    .string()
    .trim()
    .transform(Number)
    .pipe(
      z
        .number('Enter minutes')
        .int('Enter a whole number')
        .min(15, 'At least 15 minutes')
        .max(60, 'At most 60 minutes'),
    ),
  heightCm: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : Number(v)))
    .pipe(
      z
        .number('Enter a number')
        .int('Enter a whole number')
        .min(120, 'At least 120 cm')
        .max(220, 'At most 220 cm')
        .nullable(),
    ),
  weightKg: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : Number(v)))
    .pipe(z.number('Enter a number').min(35, 'At least 35 kg').max(250, 'At most 250 kg').nullable()),
});

type FieldName =
  'displayName' | 'experience' | 'goal' | 'daysPerWeek' | 'sessionMinutes' | 'heightCm' | 'weightKg';
type FieldErrors = Partial<Record<FieldName, string>>;

const FIELDS: FieldName[] = [
  'displayName',
  'experience',
  'goal',
  'daysPerWeek',
  'sessionMinutes',
  'heightCm',
  'weightKg',
];

/**
 * UI-9 Settings: profile, voice, camera, voice input, developer, where the coach runs, delete account. A guest is
 * offered sign-in instead (CR-1.8): profile, coach and account live with an account.
 */
export default function Settings() {
  const guest = useIsGuest();
  if (guest) {
    return (
      <PageShell title="Settings" description="Your profile, voice and camera preferences.">
        <div className="mx-auto w-full max-w-2xl space-y-6">
          <SignInPrompt
            icon="user"
            description="Sign in to keep your profile and preferences, and to use plans and the coach model."
          />
        </div>
      </PageShell>
    );
  }
  return <SettingsScreen />;
}

function SettingsScreen() {
  const profile = useProfile();
  const save = useSaveProfile();
  return (
    <PageShell
      title="Settings"
      description="Your profile, voice and camera preferences."
      actions={profile.data && <SaveButton saving={save.isPending} />}
    >
      <div className="mx-auto w-full max-w-2xl space-y-6">
        {profile.isPending ? (
          <SkeletonCard label="Loading settings" />
        ) : profile.isError ? (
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
        ) : (
          <SettingsForm profile={profile.data} save={save} />
        )}
        {profile.data && (
          <>
            <CoachSection />
            <DangerZone />
          </>
        )}
      </div>
    </PageShell>
  );
}

/** The page's primary action. It lives in the header band and submits the form below by id. */
function SaveButton({ saving }: { saving: boolean }) {
  return (
    <Button type="submit" form="settings-form" loading={saving}>
      Save
    </Button>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <Card flush>
        <div className="border-b border-ds-border px-6 py-4">
          <h2 id={id} className="text-lg font-medium tracking-tight text-ds-text">
            {title}
          </h2>
          {description && <p className="mt-1 text-sm text-ds-muted">{description}</p>}
        </div>
        <div className="space-y-5 p-6">{children}</div>
      </Card>
    </section>
  );
}

const EXPERIENCE = [
  { value: '', label: 'Choose…' },
  { value: 'beginner', label: 'Beginner' },
  { value: 'returning', label: 'Returning after a break' },
];
const GOALS = [
  { value: '', label: 'Choose…' },
  { value: 'general_fitness', label: 'General fitness' },
  { value: 'strength', label: 'Strength' },
  { value: 'mobility', label: 'Mobility' },
];
const DAYS = [2, 3, 4, 5].map((d) => ({ value: String(d), label: `${d} days` }));

/** Names of the voices this browser offers; empty where speech synthesis is missing. */
function useVoiceNames(): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth) return;
    const read = () => setNames(synth.getVoices().map((v) => v.name));
    read();
    synth.addEventListener?.('voiceschanged', read);
    return () => synth.removeEventListener?.('voiceschanged', read);
  }, []);
  return names;
}

function SettingsForm({ profile, save }: { profile: Profile; save: ReturnType<typeof useSaveProfile> }) {
  const s = profile.settings as ProfileSettings;
  const [values, setValues] = useState({
    displayName: profile.displayName ?? '',
    experience: profile.experience ?? '',
    goal: profile.goal ?? '',
    daysPerWeek: String(profile.daysPerWeek ?? 3),
    sessionMinutes: String(profile.sessionMinutes ?? 30),
    heightCm: profile.heightCm === null ? '' : String(profile.heightCm),
    weightKg: profile.weightKg === null ? '' : String(profile.weightKg),
  });
  const [muted, setMuted] = useState(s.voice?.muted ?? false);
  const [volume, setVolume] = useState(s.voice?.volume ?? 1);
  const [voiceName, setVoiceName] = useState(s.voice?.voiceName ?? '');
  const [speakReps, setSpeakReps] = useState(s.voice?.speakReps ?? true);
  const [mirror, setMirror] = useState(s.camera?.mirror ?? true);
  // CR-1.14: voice input is on unless the user turned it off (same default as useWorkoutSettings).
  const [voiceInput, setVoiceInput] = useState(s.voiceInput?.enabled ?? true);
  const [modelVariant, setModelVariant] = useState<'lite' | 'full'>(s.developer?.modelVariant ?? 'lite');
  const [showOverlay, setShowOverlay] = useState(s.developer?.showOverlay ?? false);
  const [pushupVariant, setPushupVariant] = useState<'full' | 'knees'>(s.exercise?.pushupVariant ?? 'full');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string>();
  const [saved, setSaved] = useState(false);
  const voices = useVoiceNames();
  const voiceOptions = [
    { value: '', label: 'Browser default' },
    ...[...new Set([...(voiceName && !voices.includes(voiceName) ? [voiceName] : []), ...voices])].map(
      (n) => ({
        value: n,
        label: n,
      }),
    ),
  ];

  const set = (key: FieldName) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setSaved(false);
  };
  const toggle = (fn: (v: boolean) => void) => (v: boolean) => {
    fn(v);
    setSaved(false);
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (save.isPending) return;
    setBanner(undefined);
    setSaved(false);
    const parsed = profileSchema.safeParse(values);
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName;
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      const first = FIELDS.find((k) => next[k]);
      const el = first && e.currentTarget.elements.namedItem(first);
      if (el instanceof HTMLElement) el.focus();
      return;
    }
    setErrors({});
    const body: ProfileUpdate = {
      ...parsed.data,
      settings: {
        voice: { muted, volume, voiceName: voiceName || null, speakReps },
        camera: { mirror },
        voiceInput: { enabled: voiceInput },
        developer: { modelVariant, showOverlay },
        exercise: { pushupVariant },
      },
    };
    try {
      await save.mutateAsync(body);
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        const next: FieldErrors = {};
        for (const d of err.details as { path?: string; message?: string }[]) {
          const key = d.path?.replace(/^\//, '') as FieldName;
          if (FIELDS.includes(key) && d.message && !next[key]) next[key] = d.message;
        }
        if (Object.keys(next).length) setErrors(next);
        else setBanner(err.message);
      } else {
        setBanner(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      }
    }
  }

  return (
    <form id="settings-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-6">
      {saved && <Alert tone="success">Settings saved</Alert>}
      {banner && <Alert tone="error">{banner}</Alert>}

      <Section title="Profile">
        <Input
          label="Display name"
          name="displayName"
          value={values.displayName}
          onChange={set('displayName')}
          error={errors.displayName}
          autoComplete="nickname"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="Experience"
            name="experience"
            options={EXPERIENCE}
            value={values.experience}
            onChange={set('experience')}
            error={errors.experience}
          />
          <Select
            label="Goal"
            name="goal"
            options={GOALS}
            value={values.goal}
            onChange={set('goal')}
            error={errors.goal}
          />
          <Select
            label="Days per week"
            name="daysPerWeek"
            options={DAYS}
            value={values.daysPerWeek}
            onChange={set('daysPerWeek')}
            error={errors.daysPerWeek}
          />
          <Input
            label="Session length (minutes)"
            name="sessionMinutes"
            type="number"
            inputMode="numeric"
            value={values.sessionMinutes}
            onChange={set('sessionMinutes')}
            error={errors.sessionMinutes}
          />
          <Input
            label="Height (cm)"
            name="heightCm"
            type="number"
            inputMode="numeric"
            value={values.heightCm}
            onChange={set('heightCm')}
            error={errors.heightCm}
            hint="Optional"
          />
          <Input
            label="Weight (kg)"
            name="weightKg"
            type="number"
            inputMode="decimal"
            value={values.weightKg}
            onChange={set('weightKg')}
            error={errors.weightKg}
            hint="Optional"
          />
        </div>
        <Select
          label="Push-up variant"
          options={[
            { value: 'full', label: 'Full push-up' },
            { value: 'knees', label: 'Knees down' },
          ]}
          value={pushupVariant}
          onChange={(e) => toggle(() => setPushupVariant(e.target.value as 'full' | 'knees'))(true)}
          hint="Knees down measures the body line from shoulder to knee."
        />
      </Section>

      <Section title="Voice" description="Spoken cues and rep counts during a workout.">
        <Toggle label="Mute coach voice" checked={muted} onChange={toggle(setMuted)} />
        <Toggle label="Speak rep numbers" checked={speakReps} onChange={toggle(setSpeakReps)} />
        <Range
          label="Volume"
          name="volume"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(v) => {
            setVolume(v);
            setSaved(false);
          }}
          format={(v) => `${Math.round(v * 100)}%`}
        />
        <Select
          label="Voice"
          options={voiceOptions}
          value={voiceName}
          onChange={(e) => toggle(() => setVoiceName(e.target.value))(true)}
        />
      </Section>

      <Section title="Camera">
        <Toggle label="Mirror front camera" checked={mirror} onChange={toggle(setMirror)} />
      </Section>

      <Section title="Voice input" description="Say commands such as pause, resume or end set.">
        <Toggle label="Voice commands" checked={voiceInput} onChange={toggle(setVoiceInput)} />
        <p className="text-sm text-ds-muted">
          In some browsers speech recognition audio is processed by the browser vendor&apos;s servers.
        </p>
      </Section>

      <Section title="Developer">
        <Select
          label="Model variant"
          options={[
            { value: 'lite', label: 'Lite (faster)' },
            { value: 'full', label: 'Full (more accurate)' },
          ]}
          value={modelVariant}
          onChange={(e) => toggle(() => setModelVariant(e.target.value as 'lite' | 'full'))(true)}
        />
        <Toggle label="Show overlay" checked={showOverlay} onChange={toggle(setShowOverlay)} />
        <p className="text-sm text-ds-muted">
          Live frames per second and inference time appear on the workout screen when the overlay is on.
        </p>
        <LastCoachSource />
        <Thresholds />
      </Section>
    </form>
  );
}

function LastCoachSource() {
  const source = useLastCoachSource();
  return (
    <DescriptionList items={[{ term: 'Last coach source', value: source ?? 'None yet in this session' }]} />
  );
}

function ruleThreshold(r: FormRule): string {
  return r.op === 'between' ? `${r.threshold}–${r.thresholdMax ?? r.threshold}` : `${r.op} ${r.threshold}`;
}

interface ThresholdRow {
  exercise: ExerciseDefinition;
  rule: FormRule;
}

const THRESHOLD_COLUMNS: Column<ThresholdRow>[] = [
  { key: 'exercise', header: 'Exercise', cell: (r) => r.exercise.name },
  { key: 'rule', header: 'Rule', cell: (r) => r.rule.name },
  { key: 'metric', header: 'Metric', cell: (r) => r.rule.metric },
  { key: 'threshold', header: 'Threshold', numeric: true, cell: (r) => ruleThreshold(r.rule) },
  { key: 'severity', header: 'Severity', hideOnMobile: true, cell: (r) => r.rule.severity },
];

/** Read-only form-rule thresholds from GET /api/exercises. */
function Thresholds() {
  const exercises = useExercises();
  if (exercises.isPending) return <SkeletonRows rows={3} label="Loading thresholds" />;
  if (exercises.isError) {
    return (
      <Alert
        tone="error"
        action={
          <Button variant="secondary" size="sm" onClick={() => void exercises.refetch()}>
            Try again
          </Button>
        }
      >
        {exercises.error.message}
      </Alert>
    );
  }
  const rows = exercises.data.items.flatMap((exercise) =>
    allRules(exercise).map((rule) => ({ exercise, rule })),
  );
  return (
    <div className="-mx-6 border-y border-ds-border">
      <DataTable
        caption="Form rule thresholds"
        columns={THRESHOLD_COLUMNS}
        rows={rows}
        rowKey={(r) => `${r.exercise.id}-${r.rule.id}`}
      />
    </div>
  );
}

/** FR-47: where the coach runs, and the data-sharing note when a hosted provider is configured. */
function CoachSection() {
  const status = useCoachStatus();
  return (
    <section aria-labelledby="coach-heading">
      <Card flush>
        <div className="border-b border-ds-border px-6 py-4">
          <h2 id="coach-heading" className="text-lg font-medium tracking-tight text-ds-text">
            Where the coach runs
          </h2>
        </div>
        <div className="space-y-3 p-6">
          {status.isPending ? (
            <SkeletonRows rows={2} label="Loading coach status" />
          ) : status.isError ? (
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
          ) : (
            <>
              <DescriptionList
                items={[{ term: 'Runs on', value: status.data.label, title: status.data.label }]}
              />
              {status.data.sendsDataToProvider && (
                <p className="text-sm text-ds-muted">
                  Your numeric set data (reps, effort, pain answer) is sent to {providerName(status.data)} to
                  plan your next set.
                </p>
              )}
              {status.data.sendsTranscriptToProvider && (
                <p className="text-sm text-ds-muted">{TRANSCRIPT_NOTICE}</p>
              )}
            </>
          )}
        </div>
      </Card>
    </section>
  );
}

function providerName(s: CoachStatus): string {
  const m = /^Hosted model \((.+)\)$/.exec(s.label);
  return s.runsOn === 'hosted' && m ? m[1]! : 'the hosted model provider';
}

/** FR-49, CR-1.5: delete the account with a fresh code emailed to the account's address. */
function DangerZone() {
  const { user, startEmail, endSession } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [banner, setBanner] = useState<string>();
  const del = useDeleteAccount();
  const busy = del.isPending || sending;
  const email = user?.email ?? '';
  // The code field takes focus once it is on screen, and again after "Send a new code".
  const [sentAt, setSentAt] = useState(0);
  useEffect(() => {
    if (sentAt) document.getElementById('delete-code')?.focus();
  }, [sentAt]);

  function close() {
    if (busy) return;
    setOpen(false);
    setSent(false);
    setCode('');
    setFieldError(undefined);
    setBanner(undefined);
  }

  async function sendCode() {
    if (busy) return;
    setBanner(undefined);
    setSending(true);
    try {
      await startEmail({ email });
      setSent(true);
      setSentAt(Date.now());
    } catch (err) {
      setBanner(describeAuthError(err).banner);
    } finally {
      setSending(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!sent) return void sendCode();
    setBanner(undefined);
    if (!/^\d{6}$/.test(code)) {
      setFieldError('Enter the 6-digit code from the email');
      return;
    }
    setFieldError(undefined);
    try {
      await del.mutateAsync({ code });
    } catch (err) {
      // The API's message (CODE_INVALID: "This code is not valid. Request a new one.").
      if (err instanceof ApiError && (err.code === 'CODE_INVALID' || err.code === 'VALIDATION_ERROR'))
        setFieldError(err.message);
      else setBanner(describeAuthError(err).banner);
      return;
    }
    setOpen(false);
    endSession();
    navigate('/', { replace: true });
  }

  return (
    <section aria-labelledby="danger-heading">
      <Card flush>
        <div className="border-b border-ds-border px-6 py-4">
          <h2 id="danger-heading" className="text-lg font-medium tracking-tight text-ds-text">
            Danger zone
          </h2>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 p-6">
          <p className="min-w-0 max-w-md text-sm text-ds-muted">
            Deleting your account removes your profile, plans and workout history for good.
          </p>
          <Button variant="danger" onClick={() => setOpen(true)}>
            Delete account
          </Button>
        </div>
      </Card>
      <Dialog
        open={open}
        onClose={close}
        title="Delete account"
        dismissible={!busy}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </Button>
            {sent ? (
              <Button variant="danger" type="submit" form="delete-account-form" loading={del.isPending}>
                Delete my account
              </Button>
            ) : (
              <Button variant="secondary" type="submit" form="delete-account-form" loading={sending}>
                Email me a code
              </Button>
            )}
          </>
        }
      >
        <form id="delete-account-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
          <p className="text-sm text-ds-muted">
            This cannot be undone. To confirm, we email a 6-digit code to {email}.
          </p>
          {banner && <Alert tone="error">{banner}</Alert>}
          {sent && (
            <>
              <p className="text-sm text-ds-muted">
                Code sent. It works for 10 minutes.{' '}
                <button
                  type="button"
                  className="font-medium text-ds-accent-text underline-offset-4 hover:underline"
                  onClick={() => void sendCode()}
                  disabled={busy}
                >
                  Send a new code
                </button>
              </p>
              <Input
                id="delete-code"
                label="6-digit code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                error={fieldError}
              />
            </>
          )}
        </form>
      </Dialog>
    </section>
  );
}
