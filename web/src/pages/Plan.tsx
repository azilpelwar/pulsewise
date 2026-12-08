import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXERCISES } from '@shared/exercises';
import { ApiError } from '@/api/client';
import { planErrorMessage } from '@/api/planErrors';
import type { Plan as PlanData, PlanBlock } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  ChipGroup,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  PageShell,
  SkeletonCard,
  useToast,
  buttonClasses,
  type Column,
} from '@/components/ui';
import { SignInPrompt } from '@/components/SignInPrompt';
import { useIsGuest } from '@/hooks/useAuth';
import { useGeneratePlan, usePlan } from '@/hooks/usePlan';

function exerciseName(id: string): string {
  return EXERCISES.find((e) => e.id === id)?.name ?? id;
}

function blockTarget(b: PlanBlock): string {
  return b.targetSeconds !== undefined
    ? `${b.sets} × ${b.targetSeconds} s`
    : `${b.sets} × ${b.targetReps} reps`;
}

const columns: Column<PlanBlock>[] = [
  {
    key: 'exercise',
    header: 'Exercise',
    cell: (b) => <span className="font-medium">{exerciseName(b.exerciseId)}</span>,
  },
  { key: 'target', header: 'Sets × target', numeric: true, cell: blockTarget },
  { key: 'rest', header: 'Rest', numeric: true, cell: (b) => `${b.restSeconds} s` },
];

/** Plan (UI-4): the four weeks of the active plan, with a way to replace it. Plans need an account (CR-1.8). */
export default function Plan() {
  const guest = useIsGuest();
  if (guest) {
    return (
      <PageShell title="Plan" description="A four-week plan from your coach.">
        <SignInPrompt
          icon="calendar"
          description="Plans are kept with your account, so you can follow them on any device."
        />
      </PageShell>
    );
  }
  return <PlanScreen />;
}

function PlanScreen() {
  const plan = usePlan();
  const generate = useGeneratePlan();
  const toast = useToast();
  const [picked, setPicked] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);

  if (plan.isPending) {
    return (
      <PageShell title="Plan">
        <SkeletonCard label="Loading your plan" />
      </PageShell>
    );
  }

  if (plan.isError) {
    return (
      <PageShell title="Plan">
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void plan.refetch()}>
              Try again
            </Button>
          }
        >
          {plan.error instanceof ApiError ? plan.error.message : 'Something went wrong'}
        </Alert>
      </PageShell>
    );
  }

  const current: PlanData | null = plan.data;

  if (!current) {
    return (
      <PageShell title="Plan">
        <Card flush>
          <EmptyState
            icon="home"
            headingLevel={2}
            title="No plan yet"
            description="Create your four-week plan from Today."
            action={
              <Link to="/" className={buttonClasses({ variant: 'secondary' })}>
                Go to Today
              </Link>
            }
          />
        </Card>
      </PageShell>
    );
  }

  const { currentWeek, todaySessionIndex } = current.progress;
  const shown = picked ?? currentWeek;
  const week = current.weeks.find((w) => w.week === shown);
  const template = current.source === 'template';

  const confirm = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    generate.mutate(undefined, {
      onSuccess: () => {
        setPicked(null);
        toast('New plan created', { tone: 'success' });
      },
      onSettled: () => {
        inFlight.current = false;
        setConfirming(false);
      },
    });
  };

  return (
    <PageShell
      title="Plan"
      description={`Week ${currentWeek} of 4 is the current week.`}
      actions={
        <Button loading={generate.isPending} onClick={() => setConfirming(true)}>
          Regenerate plan
        </Button>
      }
    >
      {generate.isError && (
        <Alert
          tone="error"
          action={
            generate.error instanceof ApiError && generate.error.code === 'PROFILE_REQUIRED' ? (
              <Link to="/onboarding" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                Finish setup
              </Link>
            ) : undefined
          }
        >
          {planErrorMessage(generate.error)}
        </Alert>
      )}

      <ChipGroup
        label="Week"
        value={String(shown)}
        onChange={(v) => setPicked(Number(v))}
        options={current.weeks.map((w) => ({
          value: String(w.week),
          label: w.week === currentWeek ? `Week ${w.week} (current)` : `Week ${w.week}`,
        }))}
      />

      <section aria-labelledby="plan-week" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plan-week" className="text-lg font-medium tracking-tight text-ds-text">
            Week {shown} of 4
          </h2>
          <Chip>{template ? 'Template' : 'Coach model'}</Chip>
        </div>
        {week?.sessions.map((s) => {
          const isToday = shown === currentWeek && s.index === todaySessionIndex;
          return (
            <Card flush key={s.index}>
              <div className="border-b border-ds-border px-6 py-4">
                <h3 className="flex flex-wrap items-center gap-3 text-lg font-medium tracking-tight text-ds-text">
                  Session {s.index + 1}
                  {isToday && <Chip>Today</Chip>}
                </h3>
              </div>
              <DataTable
                caption={`Week ${shown}, session ${s.index + 1}`}
                columns={columns}
                rows={s.blocks.map((b, i) => ({ ...b, i }))}
                rowKey={(b) => `${b.i}-${b.exerciseId}`}
              />
            </Card>
          );
        })}
        {week && week.sessions.length === 0 && (
          <p className="text-sm text-ds-muted">No sessions this week.</p>
        )}
      </section>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Regenerate your plan?"
        dismissible={!generate.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={generate.isPending}>
              Cancel
            </Button>
            <Button loading={generate.isPending} onClick={confirm}>
              Replace plan
            </Button>
          </>
        }
      >
        <p className="text-[15px] leading-relaxed text-ds-muted">
          This replaces your current plan with a new four-week plan from your profile. Your logged workouts
          are kept. Week and session progress starts again with the new plan.
        </p>
      </Dialog>
    </PageShell>
  );
}
