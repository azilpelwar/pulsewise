import { createBrowserRouter } from 'react-router-dom';
import Layout from '@/components/Layout';
import { ErrorPage } from '@/components/ui';
import AuthRoot from '@/components/AuthRoot';
import Today from '@/pages/Today';
import Plan from '@/pages/Plan';
import NotFound from '@/pages/NotFound';
import Login from '@/pages/Login';
import LoginLink from '@/pages/LoginLink';
import Onboarding from '@/pages/Onboarding';
import Register from '@/pages/Register';
import Settings from '@/pages/Settings';
import History from '@/pages/History';
import Workout from '@/pages/Workout';
import SessionSummary from '@/pages/SessionSummary';

// One route per screen in docs/SCREENS.md. Every screen opens without an account (CR-1.7): a guest works out from
// Today, and Plan, History and Settings › Coach offer "Sign in with email" instead of their data (CR-1.8).
export const routes = [
  {
    element: <AuthRoot />,
    errorElement: <ErrorPage />,
    children: [
      { path: '/login', element: <Login />, errorElement: <ErrorPage /> },
      { path: '/login/link', element: <LoginLink />, errorElement: <ErrorPage /> },
      // One email flow signs in or creates the account (CR-1.3): /register goes to /login.
      { path: '/register', element: <Register />, errorElement: <ErrorPage /> },
      // Unknown URLs: a not-found view (SCREENS.md).
      { path: '*', element: <NotFound /> },
      { path: '/onboarding', element: <Onboarding />, errorElement: <ErrorPage /> },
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
];

export const router = createBrowserRouter(routes);
