import { Link, Route, Routes } from 'react-router-dom';
import Layout from '@/components/Layout';
import { Card, EmptyState, PageShell, buttonClasses } from '@/components/ui';

function NotFoundView() {
  return (
    <PageShell title="Page not found">
      <Card flush>
        <EmptyState
          title="This page doesn't exist"
          description="The address may be wrong, or the page may have moved."
          headingLevel={2}
          action={
            <Link to="/" className={buttonClasses()}>
              Today
            </Link>
          }
        />
      </Card>
    </PageShell>
  );
}

/** Unknown routes: a not-found view inside the app shell, for guests and signed-in users alike (CR-1.7). */
export default function NotFound() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="*" element={<NotFoundView />} />
      </Route>
    </Routes>
  );
}
