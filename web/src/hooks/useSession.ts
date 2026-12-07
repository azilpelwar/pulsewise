import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { SessionDetail } from '@/api/types';
import { setLastCoachSource } from './lastCoachSource';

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

/** POST /api/coach/summary. The summary joins the cached session and its source becomes the last coach source. */
export function useSummariseSession(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.summariseSession(id),
    onSuccess: (summary) => {
      setLastCoachSource(summary.source);
      qc.setQueryData<SessionDetail>(sessionKey(id), (old) => (old ? { ...old, summary } : old));
    },
  });
}

/** DELETE /api/sessions/:id. Drops the session from the cache and refreshes session lists. */
export function useDeleteSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteSession(id),
    onSuccess: (_void, id) => {
      qc.removeQueries({ queryKey: sessionKey(id) });
      void qc.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
}
