import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EXERCISES } from '@shared/exercises';
import type { ExerciseId } from '@shared/exercises/types';
import { ApiError } from '@/api/client';
import { planErrorMessage } from '@/api/planErrors';
import type { Plan, PlanBlock } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  Input,
  PageShell,
  RadioGroup,
  SkeletonCard,
  Spinner,
  buttonClasses,
} from '@/components/ui';
import { GuestDroppedNote } from '@/components/GuestDroppedNote';
import { GUEST_EXERCISES, defaultBlock, guestStore } from '@/data/guestStore';
import { useIsGuest } from '@/hooks/useAuth';
import { useGeneratePlan, usePlan, useStartSession } from '@/hooks/usePlan';
import { useProfile } from '@/hooks/useProfile';

const DAY_MS = 24 * 60 * 60 * 1000;

function exerciseName(id: string): string {
  return EXERCISES.find((e) => e.id === id)?.name ?? id;
}

function blockTarget(b: PlanBlock): string {
  return b.targetSeconds !== undefined
    ? `${b.sets} × ${b.targetSeconds} s`
    : `${b.sets} × ${b.targetReps} reps`;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

function SetupLink() {
  return (
    <Link to="/onboarding" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
      Finish setup
    </Link>
  );
}

const linkClass = 'font-medium text-ds-accent-text underline-offset-4 hover:underline';

/**
 * Today for a guest (CR-1.18, CR-1.7): pick one exercise, adjust the default sets and reps (or hold time), start. No
 * plan, profile or account; the only gate is the one-screen safety notice, asked once and kept in the browser.
 */
function GuestToday() {
  const navigate = useNavigate();
  const [exerciseId, setExerciseId] = useState<ExerciseId>(GUEST_EXERCISES[0]!.id);
  const start = defaultBlock(exerciseId);
  const hold = start.targetSeconds !== undefined;
  const [sets, setSets] = useState(String(start.sets));
  const [target, setTarget] = useState(String(start.targetSeconds ?? start.targetReps));
  const [errors, setErrors] = useState<{ sets?: string; target?: string }>({});
  const busy = useRef(false);

  const pick = (id: string) => {
    const b = defaultBlock(id as ExerciseId);
    setExerciseId(id as ExerciseId);
    setSets(String(b.sets));
    setTarget(String(b.targetSeconds ?? b.targetReps));
    setErrors({});
  };

  function onStart(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current) return;
    const n = Number(sets);
    const t = Number(target);
    const [lo, hi] = hold ? [10, 90] : [3, 20];
    const next: typeof errors = {};
    if (!Number.isInteger(n) || n < 1 || n > 5) next.sets = 'Sets must be between 1 and 5';
    if (!Number.isInteger(t) || t < lo || t > hi)
      next.target = hold ? 'Hold time must be between 10 and 90 seconds' : 'Reps must be between 3 and 20';
    setErrors(next);
    if (next.sets || next.target) {
      e.currentTarget
        .querySelector<HTMLInputElement>(next.sets ? 'input[name="sets"]' : 'input[name="target"]')
        ?.focus();
      return;
    }
    busy.current = true;
    const block = { ...start, sets: n, ...(hold ? { targetSeconds: t } : { targetReps: t }) };
    const accepted = guestStore.getProfile().safetyAcceptedAt !== null;
    const session = accepted ? guestStore.startSession(block) : guestStore.createPendingSession(block);
    // The safety notice comes first, once (FR-2); then the workout opens for this exercise.
    if (accepted) navigate(`/workout/${session.id}`);
    else navigate('/onboarding', { state: { next: `/workout/${session.id}` } });
  }

  return (
    <PageShell title="Today" description="Pick an exercise and start. No account needed.">
      <Card flush>
        <CardHeader
          title="Pick an exercise"
          description="Your coach counts reps and watches your form through the camera."
        />
        <form onSubmit={onStart} noValidate className="space-y-5 p-6">
          <RadioGroup
            legend="Exercise"
            name="exercise"
            options={GUEST_EXERCISES.map((x) => ({ value: x.id, label: x.name }))}
            value={exerciseId}
            onChange={pick}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Sets"
              name="sets"
              type="number"
              inputMode="numeric"
              min={1}
              max={5}
              hint="1 to 5"
              value={sets}
              onChange={(e) => setSets(e.target.value)}
              error={errors.sets}
            />
            <Input
              label={hold ? 'Hold time in seconds' : 'Reps per set'}
              name="target"
              type="number"
              inputMode="numeric"
              min={hold ? 10 : 3}
              max={hold ? 90 : 20}
              hint={hold ? '10 to 90' : '3 to 20'}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              error={errors.target}
            />
          </div>
          <Button type="submit">Start workout</Button>
        </form>
      </Card>
      <p className="text-sm text-ds-muted">
        Your workouts stay in this browser.{' '}
        <Link to="/login" className={linkClass}>
          Sign in with email
        </Link>{' '}
        to keep them, follow a plan and see your history on any device.
      </p>
      <GuestDroppedNote />
    </PageShell>
  );
}

/** Today (UI-3): a guest picks an exercise (CR-1.18); a signed-in user gets today's session from the plan. */
export default function Today() {
  return useIsGuest() ? <GuestToday /> : <SignedInToday />;
}

/** Today's session from the plan's `progress` (D-20), or the way to create a plan. */
function SignedInToday() {
  const profile = useProfile();
  const plan = usePlan();
  const generate = useGeneratePlan();
  const start = useStartSession();
  const navigate = useNavigate();
  // Set on click, cleared only on error: on success the page navigates away.
  const inFlight = useRef(false);

  const header = (description?: string) => ({ title: 'Today', description });

  if (plan.isPending || profile.isPending) {
    return (
      <PageShell {...header()}>
        <SkeletonCard label="Loading today" />
      </PageShell>
    );
  }

  if (plan.isError || profile.isError) {
    const err = plan.error ?? profile.error;
    return (
      <PageShell {...header()}>
        <Alert
          tone="error"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (plan.isError) void plan.refetch();
                if (profile.isError) void profile.refetch();
              }}
            >
              Try again
            </Button>
          }
        >
          {err instanceof ApiError ? err.message : 'Something went wrong'}
        </Alert>
      </PageShell>
    );
  }

  const createPlan = (label: string, variant: 'primary' | 'secondary' = 'primary') => (
    <div className="flex flex-col items-center gap-3">
      <Button
        variant={variant}
        loading={generate.isPending}
        onClick={() => {
          if (inFlight.current) return;
          inFlight.current = true;
          generate.mutate(undefined, { onError: () => (inFlight.current = false) });
        }}
      >
        {label}
      </Button>
      {generate.isPending && (
        <span className="inline-flex items-center gap-2 text-sm text-ds-muted">
          <Spinner label="Creating your plan" />
          Your coach is building your plan. This can take a moment.
        </span>
      )}
    </div>
  );

  const generateError = generate.isError && (
    <Alert
      tone="error"
      action={
        generate.error instanceof ApiError && generate.error.code === 'PROFILE_REQUIRED' ? (
          <SetupLink />
        ) : undefined
      }
    >
      {planErrorMessage(generate.error)}
    </Alert>
  );

  const current: Plan | null = plan.data;

  if (!current) {
    return (
      <PageShell {...header('Your workout for today.')}>
        {generateError}
        <Card flush>
          <EmptyState
            icon="home"
            headingLevel={2}
            title="No plan yet"
            description="Create a four-week plan from your profile, then start today's workout."
            action={createPlan('Create my plan')}
          />
        </Card>
      </PageShell>
    );
  }

  const { currentWeek, todaySessionIndex } = current.progress;

  if (todaySessionIndex === null) {
    const complete = currentWeek >= 4;
    const nextStart = new Date(new Date(current.createdAt).getTime() + currentWeek * 7 * DAY_MS);
    return (
      <PageShell {...header(`Week ${currentWeek} of 4`)}>
        {generateError}
        <Card flush>
          {complete ? (
            <EmptyState
              icon="check"
              headingLevel={2}
              title="Plan complete"
              description="You finished all four weeks. Create a new plan to keep going."
              action={createPlan('Create a new plan')}
            />
          ) : (
            <EmptyState
              icon="check"
              headingLevel={2}
              title="This week's sessions are done"
              description={`Week ${currentWeek + 1} starts on ${formatDate(nextStart)}.`}
              action={
                <Link to="/plan" className={buttonClasses({ variant: 'secondary' })}>
                  View plan
                </Link>
              }
            />
          )}
        </Card>
      </PageShell>
    );
  }

  const session = current.weeks
    .find((w) => w.week === currentWeek)
    ?.sessions.find((s) => s.index === todaySessionIndex);
  const safetyOk = profile.data.safetyAcceptedAt !== null;
  const template = current.source === 'template';

  const onStart = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    start.mutate(
      { planId: current.id, week: currentWeek, sessionIndex: todaySessionIndex },
      {
        onSuccess: (s) => navigate(`/workout/${s.id}`),
        onError: () => {
          inFlight.current = false;
        },
      },
    );
  };

  return (
    <PageShell {...header("Today's session from your plan.")}>
      {start.isError && (
        <Alert
          tone="error"
          action={
            start.error instanceof ApiError && start.error.code === 'SAFETY_NOT_ACCEPTED' ? (
              <SetupLink />
            ) : undefined
          }
        >
          {start.error instanceof ApiError ? start.error.message : 'Could not start'}
        </Alert>
      )}
      {!safetyOk && (
        <Alert tone="info" title="One step before you start" action={<SetupLink />}>
          Accept the safety notice in onboarding to start workouts.
        </Alert>
      )}
      <Card flush>
        <CardHeader
          title={`Week ${currentWeek} · Session ${todaySessionIndex + 1}`}
          actions={<Chip>{template ? 'Template' : 'Coach model'}</Chip>}
        />
        <div className="px-6 py-4">
          {session ? (
            <ul aria-label="Exercises" className="divide-y divide-ds-border">
              {session.blocks.map((b) => (
                <li
                  key={b.exerciseId}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
                >
                  <span className="min-w-0 font-medium text-ds-text">{exerciseName(b.exerciseId)}</span>
                  <span className="text-sm tabular-nums text-ds-muted">
                    {blockTarget(b)} · {b.restSeconds} s rest
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ds-muted">This session is not in your plan.</p>
          )}
          {template && (
            <p className="mt-2 text-sm text-ds-muted">
              This plan comes from the built-in template, not the coach model.
            </p>
          )}
        </div>
        {safetyOk && session && (
          <div className="border-t border-ds-border px-6 py-4">
            <Button loading={start.isPending} onClick={onStart}>
              Start workout
            </Button>
          </div>
        )}
      </Card>
    </PageShell>
  );
}
