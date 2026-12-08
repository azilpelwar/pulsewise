import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { APP_NAME } from '@/brand';
import SiteFooter from '@/components/SiteFooter';
import { AppShell, Button, Icon, buttonClasses, type NavItem } from '@/components/ui';

const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: 'home' },
  { to: '/plan', label: 'Plan', icon: 'calendar' },
  { to: '/history', label: 'History', icon: 'clock' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];
/** A guest's Today is the exercise picker at /start; / is the public landing page for them (CR-2.2). */
const GUEST_NAV: NavItem[] = NAV.map((item) => (item.to === '/' ? { ...item, to: '/start' } : item));

/**
 * App shell: brand, nav, theme toggle, and "Sign out" (signed in) or "Sign in" (guest, CR-1.7); the footer with the
 * public pages under every screen (CR-2.3).
 */
export default function Layout() {
  const { pathname } = useLocation();
  const { logout, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  return (
    <AppShell
      appName={APP_NAME}
      homeHref="/"
      nav={isAuthenticated ? NAV : GUEST_NAV}
      activePath={pathname}
      renderLink={(item, className, content) => (
        <NavLink to={item.to} end={item.to === '/'} className={className}>
          {content}
        </NavLink>
      )}
      account={
        isAuthenticated ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<Icon name="logout" size={16} />}
            onClick={() => {
              navigate('/', { replace: true });
              void logout();
            }}
          >
            Sign out
          </Button>
        ) : (
          <Link to="/login" className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
            Sign in
          </Link>
        )
      }
    >
      <Outlet />
      <SiteFooter />
    </AppShell>
  );
}
