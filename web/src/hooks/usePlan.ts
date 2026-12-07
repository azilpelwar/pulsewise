import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '@/api/client';
import type { Plan, StartSessionRequest } from '@/api/types';
import { setLastCoachSource } from './lastCoachSource';
import { PROFILE_KEY } from './useProfile';

export const PLAN_KEY = ['plan', 'active'] as const;
export const SESSIONS_KEY = ['sessions'] as const;

/** GET /api/plans/active. Resolves to `null` when the user has no active plan (404 NO_ACTIVE_PLAN). */
export function usePlan() {
  return useQuery({
    queryKey: PLAN_KEY,
    queryFn: async (): Promise<Plan | null> => {
      try {
        return await api.getActivePlan();
      } catch (err) {
        if (err instanceof ApiError && err.status === 404 && err.code === 'NO_ACTIVE_PLAN') return null;
        throw err;
      }
    },
  });
}

/** POST /api/coach/plan. The new plan becomes the cached active plan and its source the last coach source. */
export function useGeneratePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.generatePlan(),
    onSuccess: (plan: Plan) => {
      qc.setQueryData(PLAN_KEY, plan);
      setLastCoachSource(plan.source);
    },
  });
}

/** POST /api/sessions: starts today's session. Callers navigate to `/workout/${session.id}`. */
export function useStartSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: StartSessionRequest) => api.startSession(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: SESSIONS_KEY }),
    onError: (err) => {
      // The plan was replaced or removed, or the safety notice is no longer accepted: refresh what Today shows.
      if (err instanceof ApiError && (err.code === 'PLAN_NOT_ACTIVE' || err.status === 404)) {
        void qc.invalidateQueries({ queryKey: PLAN_KEY });
      }
      if (err instanceof ApiError && err.code === 'SAFETY_NOT_ACCEPTED') {
        void qc.invalidateQueries({ queryKey: PROFILE_KEY });
      }
    },
  });
}

/** GET /api/sessions, one page (History). */
export function useSessions(limit = 20, offset = 0) {
  return useQuery({
    queryKey: [...SESSIONS_KEY, limit, offset],
    queryFn: () => api.listSessions(limit, offset),
    placeholderData: keepPreviousData,
  });
}
