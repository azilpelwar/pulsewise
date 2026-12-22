import { createBrowserRouter } from 'react-router-dom';
import Layout from '@/components/Layout';
import { ErrorPage } from '@/components/ui';
import AuthRoot from '@/components/AuthRoot';
import DocumentTitle, { type RouteHandle } from '@/components/DocumentTitle';
import Home from '@/pages/Home';
import Start from '@/pages/Start';
import Plan from '@/pages/Plan';
import NotFound from '@/pages/NotFound';
import Login from '@/pages/Login';
import LoginLink from '@/pages/LoginLink';
import Onboarding from '@/pages/Onboarding';
import Register from '@/pages/Register';
import Settings from '@/pages/Settings';
import History from '@/pages/History';
import Workout from '@/pages/Workout';
import PhoneCamera from '@/pages/PhoneCamera';
import SessionSummary from '@/pages/SessionSummary';
import About from '@/pages/About';
import Privacy from '@/pages/Privacy';
import Disclaimer from '@/pages/Disclaimer';
import Credits from '@/pages/Credits';

const title = (t: RouteHandle['title']): RouteHandle => ({ title: t });

// One route per screen in docs/SCREENS.md. Every screen opens without an account (CR-1.7): a guest lands on the
// public landing page at / (CR-2.2), works out from /start, and Plan, History and Settings › Coach offer "Sign in
// with email" instead of their data (CR-1.8). About, Privacy, Disclaimer and Credits are public (CR-2.3).
export const routes = [
  {
    element: <AuthRoot title={<DocumentTitle />} />,
    errorElement: <ErrorPage />,
    children: [
      { path: '/login', element: <Login />, errorElement: <ErrorPage />, handle: title('Sign in') },
      {
        path: '/login/link',
        element: <LoginLink />,
        errorElement: <ErrorPage />,
        handle: title('Signing in'),
      },
      // One email flow signs in or creates the account (CR-1.3): /register goes to /login.
      { path: '/register', element: <Register />, errorElement: <ErrorPage />, handle: title('Sign in') },
      // Unknown URLs: a not-found view (SCREENS.md).
      { path: '*', element: <NotFound />, handle: title('Page not found') },
      {
        path: '/onboarding',
        element: <Onboarding />,
        errorElement: <ErrorPage />,
        handle: title('Get started'),
      },
      {
        path: '/workout/:sessionId',
        element: <Workout />,
        errorElement: <ErrorPage />,
        handle: title('Workout'),
      },
      // CR-4: opened on a phone by scanning the code on the Workout screen; needs no account.
      {
        path: '/camera',
        element: <PhoneCamera />,
        errorElement: <ErrorPage />,
        handle: title('Phone camera'),
      },
      {
        element: <Layout />,
        errorElement: <ErrorPage />,
        children: [
          { path: '/', element: <Home />, handle: title({ guest: null, user: 'Today' }) },
          { path: '/start', element: <Start />, handle: title('Today') },
          { path: '/plan', element: <Plan />, handle: title('Plan') },
          { path: '/sessions/:sessionId', element: <SessionSummary />, handle: title('Session summary') },
          { path: '/history', element: <History />, handle: title('History') },
          { path: '/settings', element: <Settings />, handle: title('Settings') },
          { path: '/about', element: <About />, handle: title('About') },
          { path: '/privacy', element: <Privacy />, handle: title('Privacy') },
          { path: '/disclaimer', element: <Disclaimer />, handle: title('Disclaimer') },
          { path: '/credits', element: <Credits />, handle: title('Credits') },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
