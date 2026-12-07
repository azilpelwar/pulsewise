import { Button } from './Button';
import { PageShell } from './Layout';
import { Alert } from './States';

/**
 * Full-screen fallback when a screen fails to load or crashes while rendering (a lazy route's chunk is gone after a
 * redeploy, an error boundary caught a throw). Use it as the router's error element, inside the app shell.
 * Data errors on a working screen use an inline `Alert` instead.
 */
export function ErrorPage({
  title = 'Page not loaded',
  message = 'This page could not load. Reload to get the latest version.',
  actionLabel = 'Reload',
  onAction = () => window.location.reload(),
}: {
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <PageShell title={title}>
      <Alert
        tone="error"
        action={
          <Button variant="secondary" size="sm" onClick={onAction}>
            {actionLabel}
          </Button>
        }
      >
        {message}
      </Alert>
    </PageShell>
  );
}
