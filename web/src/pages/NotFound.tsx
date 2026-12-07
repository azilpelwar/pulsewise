import { Link, Route, Routes } from 'react-router-dom';
import Layout from '@/components/Layout';
import { Card, EmptyState, PageShell, buttonClasses } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';

function NotFoundView({ signedIn }: { signedIn: boolean }) {
  return (
    <PageShell title="Page not found">
      <Card flush>
        <EmptyState
          title="This page doesn't exist"
          description="The address may be wrong, or the page may have moved."
          headingLevel={2}
          action={
            <Link to={signedIn ? '/' : '/login'} className={buttonClasses()}>
              {signedIn ? 'Today' : 'Sign in'}
            </Link>
          }
        />
      </Card>
    </PageShell>
  );
}

/** Unknown routes: reachable signed out (no redirect to /login); signed-in users keep the app shell. */
export default function NotFound() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <NotFoundView signedIn={false} />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="*" element={<NotFoundView signedIn />} />
      </Route>
    </Routes>
  );
}
