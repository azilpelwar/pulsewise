import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { allRules, EXERCISES } from '@shared/exercises';
import { ApiError } from '@/api/client';
import { planErrorMessage } from '@/api/planErrors';
import type { SessionDetail, SetLog } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DataTable,
  Dialog,
  EmptyState,
  PageShell,
  SkeletonCard,
  StatCard,
  buttonClasses,
  useToast,
  type Column,
} from '@/components/ui';
import { useHomePath } from '@/hooks/useHomePath';
import { useDeleteSession, useSession, useSummariseSession } from '@/hooks/useSession';
import { DEFAULT_VOICE_SETTINGS, Speaker, type VoiceSettings } from '@/vision/voice';

/** Navigation state from the voice-first workout: read the summary aloud once (CR-1.15). */
export interface ReadAloudState {
  readAloud?: boolean;
  voice?: VoiceSettings;
}

function exerciseName(id: string): string {
  return EXERCISES.find((e) => e.id === id)?.name ?? id;
}

function isHold(set: SetLog): boolean {
  return EXERCISES.find((e) => e.id === set.exerciseId)?.mode === 'hold' || set.targetSeconds !== undefined;
}

interface ExerciseRow {
  exerciseId: string;
  sets: number;
  reps: number;
  holdSeconds: number;
  partials: number;
  hold: boolean;
  topFormIssue: string;
  status: string;
}

function ruleName(exerciseId: string, ruleId: string): string {
  const rules = EXERCISES.filter((e) => e.id === exerciseId).flatMap(allRules);
  return rules.find((r) => r.id === ruleId)?.name ?? ruleId;
}

/** One row per exercise, in the order the exercises were first logged. */
function byExercise(sets: SetLog[]): ExerciseRow[] {
  const rows = new Map<string, ExerciseRow & { pain: boolean; discomfort: boolean; stopped: boolean }>();
  for (const s of sets) {
    const row = rows.get(s.exerciseId) ?? {
      exerciseId: s.exerciseId,
      sets: 0,
      reps: 0,
      holdSeconds: 0,
      partials: 0,
      hold: false,
      topFormIssue: 'None',
      status: '',
      pain: false,
      discomfort: false,
      stopped: false,
    };
    row.sets += 1;
    row.reps += s.repsDone;
    row.holdSeconds += s.holdSeconds;
    row.partials += s.partialReps ?? 0;
    row.hold ||= isHold(s);
    if (row.topFormIssue === 'None' && s.topFormIssue)
      row.topFormIssue = ruleName(s.exerciseId, s.topFormIssue);
    row.pain ||= s.pain === 'pain';
    row.discomfort ||= s.pain === 'mild_discomfort';
    row.stopped ||= s.recommendation?.action === 'stop_exercise';
    rows.set(s.exerciseId, row);
  }
  return [...rows.values()].map((r) => ({
    ...r,
    status: r.stopped ? 'Stopped' : r.pain ? 'Pain reported' : r.discomfort ? 'Mild discomfort' : 'Completed',
  }));
}

const COLUMNS: Column<ExerciseRow>[] = [
  { key: 'exercise', header: 'Exercise', cell: (r) => exerciseName(r.exerciseId) },
  { key: 'sets', header: 'Sets', numeric: true, cell: (r) => r.sets },
  {
    key: 'result',
    header: 'Reps / hold',
    numeric: true,
    cell: (r) => (r.hold ? `${r.holdSeconds} s` : r.reps),
  },
  { key: 'partial', header: 'Partials', numeric: true, hideOnMobile: true, cell: (r) => r.partials },
  { key: 'form', header: 'Top form issue', hideOnMobile: true, cell: (r) => r.topFormIssue },
  { key: 'status', header: 'Status', cell: (r) => r.status },
];

function totals(session: SessionDetail) {
  return session.sets.reduce((t, s) => ({ reps: t.reps + s.repsDone, hold: t.hold + s.holdSeconds }), {
    reps: 0,
    hold: 0,
  });
}

/** Session summary (UI-7): totals, the sets, and the coach's summary (generated once when none is stored). */
export default function SessionSummary() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const home = useHomePath();
  const session = useSession(sessionId);
  const summarise = useSummariseSession(sessionId ?? '');
  const remove = useDeleteSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  // One automatic request per opened session; Try again is the only other way to ask.
  const requested = useRef<string | null>(null);
  const deleting = useRef(false);

  const detail = session.data;
  const needsSummary = !!detail && detail.summary === null && detail.sets.length > 0;
  const mutate = summarise.mutate;
  useEffect(() => {
    if (!needsSummary || !sessionId || requested.current === sessionId) return;
    requested.current = sessionId;
    mutate();
  }, [needsSummary, sessionId, mutate]);

  // CR-1.15: after a voice workout the bullets are read aloud, once, in order. The flag is cleared from the history
  // entry at once, so a reload or coming back does not read them again.
  const location = useLocation();
  const readAloud = (location.state as ReadAloudState | null) ?? null;
  const speaker = useMemo(() => new Speaker(), []);
  const readFor = useRef<string | null>(null);
  const bullets = (detail?.summary ?? summarise.data)?.bullets ?? null;
  useEffect(() => {
    if (!readAloud?.readAloud || !bullets || !sessionId || readFor.current === sessionId) return;
    readFor.current = sessionId;
    speaker.configure(readAloud.voice ?? DEFAULT_VOICE_SETTINGS);
    void (async () => {
      for (const b of bullets) await speaker.say(b);
    })();
    navigate(location.pathname, { replace: true, state: null });
  }, [readAloud, bullets, sessionId, speaker, navigate, location.pathname]);
  useEffect(() => () => speaker.cancel(), [speaker]);

  const header = { title: 'Session summary' };
  const back = (
    <Link to={home} className={buttonClasses({ variant: 'primary' })}>
      Back to Today
    </Link>
  );

  if (session.isPending) {
    return (
      <PageShell {...header}>
        <SkeletonCard label="Loading session" />
      </PageShell>
    );
  }

  if (session.isError) {
    if (session.error instanceof ApiError && session.error.status === 404) {
      return (
        <PageShell {...header}>
          <Card flush>
            <EmptyState
              icon="home"
              headingLevel={2}
              title="Session not found"
              description="It may have been deleted, or the address is wrong."
              action={back}
            />
          </Card>
        </PageShell>
      );
    }
    return (
      <PageShell {...header}>
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void session.refetch()}>
              Try again
            </Button>
          }
        >
          {session.error instanceof ApiError ? session.error.message : 'Something went wrong'}
        </Alert>
      </PageShell>
    );
  }

  const data = session.data;
  const { reps, hold } = totals(data);
  const summary = data.summary ?? summarise.data ?? null;
  const when = new Date(data.completedAt ?? data.startedAt).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const confirmDelete = () => {
    if (deleting.current || !sessionId) return;
    deleting.current = true;
    remove.mutate(sessionId, {
      onSuccess: () => {
        toast('Session deleted');
        navigate('/history');
      },
      onError: () => {
        deleting.current = false;
      },
    });
  };

  let coach;
  if (summary) {
    coach = (
      <div className="px-6 py-4">
        <ul aria-label="Coach summary" className="list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
          {summary.bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-ds-muted">
          Written by:{' '}
          <span className="font-medium text-ds-text">
            {summary.source === 'rules' ? 'Built-in rules' : 'Coach model'}
          </span>
        </p>
      </div>
    );
  } else if (data.sets.length === 0) {
    coach = <p className="px-6 py-4 text-sm text-ds-muted">A summary needs at least one logged set.</p>;
  } else if (summarise.isError) {
    coach = (
      <div className="px-6 py-4">
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => summarise.mutate()}>
              Try again
            </Button>
          }
        >
          {planErrorMessage(summarise.error, 'summary')}
        </Alert>
      </div>
    );
  } else {
    coach = (
      <div className="px-6 py-4">
        <SkeletonCard label="Writing your summary" />
      </div>
    );
  }

  return (
    <PageShell
      {...header}
      description={`${when}${
        // A guest or imported session has no plan position (CR-1.7).
        data.week !== null && data.sessionIndex !== null
          ? ` · Week ${data.week}, session ${data.sessionIndex + 1}`
          : ''
      }${data.status === 'in_progress' ? ' · In progress' : ''}`}
      actions={back}
    >
      <StatCard
        label="Total reps"
        value={reps}
        change={`${data.sets.length} ${data.sets.length === 1 ? 'set' : 'sets'} · ${hold} s hold`}
      />

      <Card flush>
        <CardHeader title="Exercises" description="One row per exercise, summed over its sets." />
        {data.sets.length === 0 ? (
          <p className="px-6 py-4 text-sm text-ds-muted">No sets were logged in this session.</p>
        ) : (
          <DataTable
            caption="Exercises in this session"
            columns={COLUMNS}
            rows={byExercise(data.sets)}
            rowKey={(r) => r.exerciseId}
          />
        )}
      </Card>

      <Card flush>
        <CardHeader title="Coach summary" />
        {coach}
      </Card>

      <div className="flex justify-end">
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Delete session
        </Button>
      </div>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Delete this session?"
        dismissible={!remove.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={remove.isPending}>
              Cancel
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={confirmDelete}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[15px] leading-relaxed text-ds-muted">
          This removes the session and all of its logged sets. It cannot be undone.
        </p>
        {remove.isError && (
          <div className="mt-4">
            <Alert tone="error">
              {remove.error instanceof ApiError ? remove.error.message : 'Could not delete the session'}
            </Alert>
          </div>
        )}
      </Dialog>
    </PageShell>
  );
}
