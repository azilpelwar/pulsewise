import { useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EXERCISES } from '@shared/exercises';
import { ApiError } from '@/api/client';
import type { Plan, PlanBlock } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  PageShell,
  SkeletonCard,
  Spinner,
  buttonClasses,
} from '@/components/ui';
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

/** Plain-language message for a failed plan request (429 says how long to wait). */
function planErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
    const first = err.details[0] as { retryAfterSeconds?: unknown } | undefined;
    const seconds = typeof first?.retryAfterSeconds === 'number' ? first.retryAfterSeconds : undefined;
    if (seconds === undefined) return 'Too many plan requests. Try again later';
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `Too many plan requests. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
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

/** Today (UI-3): today's session from the plan's `progress` (D-20), or the way to create a plan. */
export default function Today() {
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
