import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiStore } from '@/data/apiStore';
import { guestStore } from '@/data/guestStore';
import type { WorkoutDataPort } from '@/data/port';
import { useIsGuest } from '@/hooks/useAuth';
import { sessionKey } from '@/hooks/useSession';

/**
 * The workout's data port (CR-1.7): the browser store for a guest, the API store when signed in. Pinned when the
 * Workout screen mounts: a sign-in in another tab must not move a running guest workout to the API mid-session (its
 * ids live only in this browser). The session stays in the guest store until it ends; then it is imported.
 */
export function useWorkoutData(): WorkoutDataPort {
  const live = useIsGuest() ? guestStore : apiStore;
  const [pinned] = useState<WorkoutDataPort>(live);
  return pinned;
}

/** The session the Workout screen runs, through the port (same cache key as `useSession`). */
export function useWorkoutSession(port: WorkoutDataPort, id: string | undefined) {
  return useQuery({
    queryKey: sessionKey(id ?? ''),
    queryFn: () => port.getSession(id as string),
    enabled: !!id,
    refetchOnWindowFocus: false,
    // A sign-in in another tab clears the query cache: the running workout keeps showing its session while it is
    // read again, instead of dropping back to the skeleton and losing its place.
    placeholderData: keepPreviousData,
  });
}
