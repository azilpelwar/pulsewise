import { createBrowserRouter } from 'react-router-dom';
import Layout from '@/components/Layout';
import { ErrorPage } from '@/components/ui';
import Home from '@/pages/Home';
import Placeholder, { NarrowPlaceholder, WorkoutPlaceholder } from '@/pages/Placeholder';

// One route per screen in docs/SCREENS.md. Only Home is real so far.
export const routes = [
  { path: '/login', element: <NarrowPlaceholder title="Sign in" />, errorElement: <ErrorPage /> },
  { path: '/register', element: <NarrowPlaceholder title="Create account" />, errorElement: <ErrorPage /> },
  { path: '/onboarding', element: <NarrowPlaceholder title="Onboarding" />, errorElement: <ErrorPage /> },
  { path: '/workout/:sessionId', element: <WorkoutPlaceholder />, errorElement: <ErrorPage /> },
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/plan', element: <Placeholder title="Plan" /> },
      { path: '/sessions/:sessionId', element: <Placeholder title="Session summary" /> },
      { path: '/history', element: <Placeholder title="History" /> },
      { path: '/settings', element: <Placeholder title="Settings" /> },
      { path: '*', element: <Placeholder title="Page not found" /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
