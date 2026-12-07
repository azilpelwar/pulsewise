import { createBrowserRouter } from 'react-router-dom';
import Layout from '@/components/Layout';
import { ErrorPage } from '@/components/ui';
import AuthRoot from '@/components/AuthRoot';
import RequireAuth from '@/components/RequireAuth';
import Today from '@/pages/Today';
import Plan from '@/pages/Plan';
import NotFound from '@/pages/NotFound';
import Login from '@/pages/Login';
import Onboarding from '@/pages/Onboarding';
import Register from '@/pages/Register';
import Settings from '@/pages/Settings';
import History from '@/pages/History';
import Workout from '@/pages/Workout';
import SessionSummary from '@/pages/SessionSummary';

// One route per screen in docs/SCREENS.md. Login, Register, Onboarding, Settings, Today, Plan, Workout, Summary and History are all real.
export const routes = [
  {
    element: <AuthRoot />,
    errorElement: <ErrorPage />,
    children: [
      { path: '/login', element: <Login />, errorElement: <ErrorPage /> },
      { path: '/register', element: <Register />, errorElement: <ErrorPage /> },
      // Unknown URLs: a not-found view for everyone, signed in or not (SCREENS.md).
      { path: '*', element: <NotFound /> },
      {
        // Everything below needs a signed-in user (UI-1: signed-out visitors are sent to /login).
        element: <RequireAuth />,
        children: [
          {
            path: '/onboarding',
            element: <Onboarding />,
            errorElement: <ErrorPage />,
          },
          { path: '/workout/:sessionId', element: <Workout />, errorElement: <ErrorPage /> },
          {
            element: <Layout />,
            errorElement: <ErrorPage />,
            children: [
              { path: '/', element: <Today /> },
              { path: '/plan', element: <Plan /> },
              { path: '/sessions/:sessionId', element: <SessionSummary /> },
              { path: '/history', element: <History /> },
              { path: '/settings', element: <Settings /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
