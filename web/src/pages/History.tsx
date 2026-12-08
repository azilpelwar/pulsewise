import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXERCISES } from '@shared/exercises';
import { ApiError } from '@/api/client';
import type { SessionListItem } from '@/api/types';
import {
  Alert,
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  PageShell,
  SkeletonCard,
  StatusDot,
  buttonClasses,
  useToast,
  type Column,
} from '@/components/ui';
import { GuestDroppedNote } from '@/components/GuestDroppedNote';
import { SignInPrompt } from '@/components/SignInPrompt';
import { useIsGuest } from '@/hooks/useAuth';
import { useSessions } from '@/hooks/usePlan';
import { useDeleteSession } from '@/hooks/useSession';

const PAGE_SIZE = 20;

const exerciseName = (id: string) => EXERCISES.find((e) => e.id === id)?.name ?? id;

function dateOf(s: SessionListItem): string {
  return new Date(s.completedAt ?? s.startedAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Week 2, session 1" for a plan session; a workout not started from a plan (CR-1.9) has no week. */
function sessionLabel(s: SessionListItem): string {
  return s.week === null || s.sessionIndex === null
    ? 'Single exercise'
    : `Week ${s.week}, session ${s.sessionIndex + 1}`;
}

/**
 * History (UI-8): past sessions newest first, 20 per page, each opening its summary; delete behind a confirm.
 * History across devices needs an account (CR-1.8): a guest is offered sign-in.
 */
export default function History() {
  const guest = useIsGuest();
  if (guest) {
    return (
      <PageShell title="History" description="Your past workouts.">
        <SignInPrompt
          icon="clock"
          description="Sign in to keep your workouts. The ones you did in this browser move to your account."
        />
        <GuestDroppedNote />
      </PageShell>
    );
  }
  return <HistoryScreen />;
}

function HistoryScreen() {
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<SessionListItem | null>(null);
  const sessions = useSessions(PAGE_SIZE, offset);
  const remove = useDeleteSession();
  const toast = useToast();
  const deleting = useRef(false);

  // The page emptied (its last rows were deleted): step back to the last page that has rows, or to the first.
  const emptied =
    sessions.data !== undefined &&
    !sessions.isPlaceholderData &&
    sessions.data.items.length === 0 &&
    sessions.data.total > 0 &&
    offset > 0;
  const knownTotal = sessions.data?.total ?? 0;
  useEffect(() => {
    if (!emptied) return;
    const last = Math.max(0, Math.ceil(knownTotal / PAGE_SIZE) - 1) * PAGE_SIZE;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing the page to server data after a delete
    setOffset(last < offset ? last : 0);
  }, [emptied, knownTotal, offset]);

  const columns: Column<SessionListItem>[] = [
    {
      key: 'date',
      header: 'Date',
      cell: (s) => (
        <Link to={`/sessions/${s.id}`} className="font-medium text-ds-accent-text hover:underline">
          {dateOf(s)}
        </Link>
      ),
    },
    {
      key: 'session',
      header: 'Session',
      cell: sessionLabel,
    },
    {
      key: 'exercises',
      header: 'Exercises',
      hideOnMobile: true,
      cell: (s) => s.exerciseIds.map(exerciseName).join(', '),
    },
    { key: 'sets', header: 'Sets', numeric: true, cell: (s) => s.setCount },
    { key: 'reps', header: 'Reps', numeric: true, hideOnMobile: true, cell: (s) => s.totalReps },
    {
      key: 'status',
      header: 'Status',
      cell: (s) =>
        s.status === 'completed' ? (
          <StatusDot tone="success" label="Completed" />
        ) : (
          <StatusDot tone="accent" label="In progress" />
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      numeric: true,
      cell: (s) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Delete session of ${dateOf(s)}, ${sessionLabel(s).toLowerCase()}`}
          onClick={() => setTarget(s)}
        >
          Delete
        </Button>
      ),
    },
  ];

  const confirmDelete = () => {
    if (deleting.current || !target) return;
    deleting.current = true;
    remove.mutate(target.id, {
      onSuccess: () => {
        deleting.current = false;
        setTarget(null);
        toast('Session deleted');
      },
      onError: () => {
        deleting.current = false;
      },
    });
  };

  const closeDialog = () => {
    setTarget(null);
    remove.reset();
  };

  let body;
  if (sessions.isPending) {
    body = <SkeletonCard label="Loading history" />;
  } else if (sessions.isError) {
    body = (
      <Alert
        tone="error"
        action={
          <Button variant="secondary" size="sm" onClick={() => void sessions.refetch()}>
            Try again
          </Button>
        }
      >
        {sessions.error instanceof ApiError ? sessions.error.message : 'Something went wrong'}
      </Alert>
    );
  } else {
    const { items, total } = sessions.data;
    if (items.length === 0 && total > 0 && offset > 0) {
      body = <SkeletonCard label="Loading history" />;
    } else if (total === 0) {
      body = (
        <Card flush>
          <EmptyState
            icon="calendar"
            headingLevel={2}
            title="No workouts yet"
            description="Finish a session and it shows up here."
            action={
              <Link to="/" className={buttonClasses({ variant: 'primary' })}>
                Go to Today
              </Link>
            }
          />
        </Card>
      );
    } else {
      // Shown rows may still be the previous page while the next one loads: label them by their own offset.
      const from = sessions.data.offset + 1;
      const to = sessions.data.offset + items.length;
      body = (
        <Card flush>
          <DataTable caption="Past sessions" columns={columns} rows={items} rowKey={(s) => s.id} />
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-3 border-t border-ds-border px-4 py-3">
              <p className="text-sm text-ds-muted tabular-nums" aria-live="polite">
                {from}–{to} of {total}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Card>
      );
    }
  }

  return (
    <PageShell title="History" description="Your past workouts, newest first.">
      {body}
      <Dialog
        open={target !== null}
        onClose={closeDialog}
        title="Delete this session?"
        dismissible={!remove.isPending}
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog} disabled={remove.isPending}>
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
