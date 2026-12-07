import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { AppShell, Button, Icon, type NavItem } from '@/components/ui';

export const APP_NAME = 'Health';

const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: 'home' },
  { to: '/plan', label: 'Plan', icon: 'calendar' },
  { to: '/history', label: 'History', icon: 'clock' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

/** App shell for signed-in screens: brand, nav, theme toggle, log out (no-op until the auth slice). */
export default function Layout() {
  const { pathname } = useLocation();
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
        <Button variant="ghost" size="sm" icon={<Icon name="logout" size={16} />} onClick={() => undefined}>
          Log out
        </Button>
      }
    >
      <Outlet />
    </AppShell>
  );
}
