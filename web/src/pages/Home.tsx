import { useIsGuest } from '@/hooks/useAuth';
import Landing from './Landing';
import Today from './Today';

/** `/` (CR-2.2): the public landing page for visitors who are not signed in, Today for signed-in users. */
export default function Home() {
  return useIsGuest() ? <Landing /> : <Today />;
}
