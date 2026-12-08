import { Navigate } from 'react-router-dom';
import { useIsGuest } from '@/hooks/useAuth';
import Today from './Today';

/**
 * `/start` (CR-2.2): the guest exercise picker (CR-1.18), reached from the landing page's "Start a workout". A
 * signed-in user's Today lives at `/`.
 */
export default function Start() {
  return useIsGuest() ? <Today /> : <Navigate to="/" replace />;
}
