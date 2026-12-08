import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { AppShell, Button, Icon, buttonClasses, type NavItem } from '@/components/ui';

export const APP_NAME = 'Health';

const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: 'home' },
  { to: '/plan', label: 'Plan', icon: 'calendar' },
  { to: '/history', label: 'History', icon: 'clock' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

/** App shell: brand, nav, theme toggle, and "Sign out" (signed in) or "Sign in" (guest, CR-1.7). */
export default function Layout() {
  const { pathname } = useLocation();
  const { logout, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  return (
    <AppShell
      appName={APP_NAME}
      homeHref="/"
      nav={NAV}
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
    </AppShell>
  );
}
