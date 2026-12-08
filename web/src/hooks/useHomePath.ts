import { useIsGuest } from './useAuth';

/** Where "Today" is: `/start` (the exercise picker) for a guest, `/` for a signed-in user (CR-2.2). */
export function useHomePath(): string {
  return useIsGuest() ? '/start' : '/';
}
