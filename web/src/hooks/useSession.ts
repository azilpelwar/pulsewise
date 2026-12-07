import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

export const sessionKey = (id: string) => ['session', id] as const;

/** GET /api/sessions/:id: the session's blocks and logged sets (Workout, Summary). */
export function useSession(id: string | undefined) {
  return useQuery({
    queryKey: sessionKey(id ?? ''),
    queryFn: () => api.getSession(id as string),
    enabled: !!id,
    refetchOnWindowFocus: false,
  });
}
