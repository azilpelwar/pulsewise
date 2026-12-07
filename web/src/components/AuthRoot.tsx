import { Outlet } from 'react-router-dom';
import { AuthProvider } from '@/hooks/useAuth';

/** Root route: puts the session (token, refresh timer) above every screen. */
export default function AuthRoot() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}
