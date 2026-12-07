import { Card, EmptyState, NarrowShell, PageShell } from '@/components/ui';

/** Screens from docs/SCREENS.md that a later slice builds (AppShell layout). */
export default function Placeholder({ title }: { title: string }) {
  return (
    <PageShell title={title}>
      <Card flush>
        <EmptyState
          title="Coming soon"
          description="This screen is built in a later slice."
          headingLevel={2}
        />
      </Card>
    </PageShell>
  );
}

/** Same, for the visitor/onboarding screens that use the narrow layout. */
export function NarrowPlaceholder({ title }: { title: string }) {
  return (
    <NarrowShell>
      <Card>
        <h1 className="text-[28px] font-medium tracking-tight text-ds-text sm:text-[30px]">{title}</h1>
        <p className="mt-2 text-sm text-ds-muted">This screen is built in a later slice.</p>
      </Card>
    </NarrowShell>
  );
}

/** Immersive Workout (UI-5): no app shell; a visible way back and a visually hidden h1. */
export function WorkoutPlaceholder() {
  return (
    <div className="min-h-screen bg-ds-canvas">
      <h1 className="sr-only">Workout</h1>
      <div className="border-b border-ds-border bg-ds-card px-4 py-3">
        <a href="/" className="text-sm font-medium text-ds-accent-text">
          Leave workout
        </a>
      </div>
      <p className="p-6 text-sm text-ds-muted">The workout screen is built in a later slice.</p>
    </div>
  );
}
