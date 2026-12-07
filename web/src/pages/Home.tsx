import { Alert, Button, Card, PageShell, SkeletonCard } from '@/components/ui';
import { useHealth } from '@/hooks/useHealth';

/** Placeholder for Today (UI-3): shows the API health result until that screen is built. */
export default function Home() {
  const health = useHealth();
  return (
    <PageShell title="Today" description="Your workout for today will appear here.">
      {health.isPending ? (
        <SkeletonCard label="Checking the API" />
      ) : health.isError ? (
        <Alert
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={() => void health.refetch()}>
              Try again
            </Button>
          }
        >
          {health.error.message}
        </Alert>
      ) : (
        <Card>
          <p className="text-[15px] text-ds-text">
            API: <span className="font-medium">{health.data.status}</span>
          </p>
        </Card>
      )}
    </PageShell>
  );
}
