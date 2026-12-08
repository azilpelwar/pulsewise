import { useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Alert, Button, Dialog, NarrowShell, SkeletonCard } from '@/components/ui';
import { AuthProvider, useAuth } from '@/hooks/useAuth';

/** The first refresh failed without saying who is signed in (offline, 5xx, 429): wait and retry, never guess guest. */
function Retrying() {
  const { retryMessage, refreshNow } = useAuth();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await refreshNow();
    } finally {
      setBusy(false);
    }
  };
  return (
    <NarrowShell>
      <h1 className="sr-only">Reconnecting</h1>
      <Alert
        tone="info"
        title="Reconnecting"
        action={
          <Button variant="secondary" size="sm" loading={busy} onClick={() => void retry()}>
            Try again
          </Button>
        }
      >
        {retryMessage ?? 'The server did not answer. Trying again shortly.'} Your workout and any sets not
        saved yet stay on this device.
      </Alert>
    </NarrowShell>
  );
}

/** Guest data the account refused for good: retry or discard it. Not shown over the immersive Workout screen. */
function ImportProblemBanner() {
  const { importProblem, retryImport, discardGuestData } = useAuth();
  const { pathname } = useLocation();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!importProblem || pathname.startsWith('/workout/')) return null;
  const retry = async () => {
    setBusy(true);
    try {
      await retryImport();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-b border-ds-border bg-ds-card">
      <div className="mx-auto max-w-ds px-6 py-3">
        <Alert
          title="Workouts from this browser were not moved to your account"
          action={
            <div className="flex flex-wrap gap-3">
              <Button variant="danger" size="sm" onClick={() => setConfirming(true)}>
                Discard them
              </Button>
              <Button variant="secondary" size="sm" loading={busy} onClick={() => void retry()}>
                Try again
              </Button>
            </div>
          }
        >
          {importProblem.message}
        </Alert>
      </div>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Discard workouts from this browser?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false);
                discardGuestData();
              }}
            >
              Discard
            </Button>
          </>
        }
      >
        <p className="text-[15px] leading-relaxed text-ds-text">
          The workouts, answers and settings kept in this browser without an account are deleted. Your account
          is not changed.
        </p>
      </Dialog>
    </div>
  );
}

/** Waits for the first answer about the session (cookie refresh), so no screen fetches as the wrong kind of user. */
function Ready({ title }: { title?: ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <NarrowShell>
        <h1 className="sr-only">Loading</h1>
        <SkeletonCard label="Loading" />
      </NarrowShell>
    );
  }
  if (status === 'retrying') return <Retrying />;
  return (
    <>
      {title}
      <ImportProblemBanner />
      <Outlet />
    </>
  );
}

/**
 * Root route: puts the session (memory token, refresh timer, guest or signed in) above every screen. `title` is the
 * router's tab-title setter (DocumentTitle, CR-2.1), rendered once the session is known.
 */
export default function AuthRoot({ title }: { title?: ReactNode }) {
  return (
    <AuthProvider>
      <Ready title={title} />
    </AuthProvider>
  );
}
