import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { SessionDetail } from '@/api/types';
import { guestStore } from '@/data/guestStore';
import { setLastCoachSource } from './lastCoachSource';
import { useIsGuest } from './useAuth';

export const sessionKey = (id: string) => ['session', id] as const;

/** GET /api/sessions/:id: the session's blocks and logged sets (Workout, Summary). A guest reads the browser. */
export function useSession(id: string | undefined) {
  const guest = useIsGuest();
  return useQuery({
    queryKey: sessionKey(id ?? ''),
    queryFn: () => (guest ? guestStore.getSession(id as string) : api.getSession(id as string)),
    enabled: !!id,
    refetchOnWindowFocus: false,
  });
}

/**
 * POST /api/coach/summary (a guest: the shared rules in the browser). The summary joins the cached session and its
 * source becomes the last coach source.
 */
export function useSummariseSession(id: string) {
  const qc = useQueryClient();
  const guest = useIsGuest();
  return useMutation({
    mutationFn: () => (guest ? guestStore.summarise(id) : api.summariseSession(id)),
    onSuccess: (summary) => {
      setLastCoachSource(summary.source);
      qc.setQueryData<SessionDetail>(sessionKey(id), (old) => (old ? { ...old, summary } : old));
    },
  });
}

/** DELETE /api/sessions/:id (a guest: the browser). Drops the session from the cache and refreshes session lists. */
export function useDeleteSession() {
  const qc = useQueryClient();
  const guest = useIsGuest();
  return useMutation({
    mutationFn: async (id: string) => (guest ? guestStore.deleteSession(id) : api.deleteSession(id)),
    onSuccess: (_void, id) => {
      qc.removeQueries({ queryKey: sessionKey(id) });
      void qc.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
}
