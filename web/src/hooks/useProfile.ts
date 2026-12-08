import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EXERCISES } from '@shared/exercises';
import { api } from '@/api/client';
import type { DeleteAccountRequest, ExerciseList, Profile, ProfileUpdate, SafetyRequest } from '@/api/types';
import { guestStore } from '@/data/guestStore';
import { useIsGuest } from './useAuth';

export const PROFILE_KEY = ['profile'] as const;

/** GET /api/me/profile; for a guest, the profile kept in this browser (CR-1.7). */
export function useProfile() {
  const guest = useIsGuest();
  return useQuery({
    queryKey: PROFILE_KEY,
    queryFn: guest ? () => Promise.resolve(guestStore.getProfile()) : api.getProfile,
  });
}

/** PUT /api/me/profile (a guest: the browser). The answer (the full profile) replaces the cached one. */
export function useSaveProfile() {
  const qc = useQueryClient();
  const guest = useIsGuest();
  return useMutation({
    mutationFn: (body: ProfileUpdate) =>
      guest ? Promise.resolve(guestStore.saveProfile(body)) : api.saveProfile(body),
    onSuccess: (profile: Profile) => qc.setQueryData(PROFILE_KEY, profile),
  });
}

/** POST /api/me/safety (a guest: the browser, same rules). Refetches the profile, since safetyAcceptedAt changes. */
export function useAcceptSafety() {
  const qc = useQueryClient();
  const guest = useIsGuest();
  return useMutation({
    mutationFn: async (body: SafetyRequest) =>
      guest ? guestStore.acceptSafety(body) : api.acceptSafety(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: PROFILE_KEY }),
  });
}

/** GET /api/coach/status: whether numeric set data leaves the server (FR-2, FR-47). Guests use the browser rules. */
export function useCoachStatus() {
  const guest = useIsGuest();
  return useQuery({
    queryKey: ['coach-status', guest ? 'guest' : 'api'],
    queryFn: guest ? () => Promise.resolve(guestStore.coachStatus()) : api.coachStatus,
  });
}

/**
 * GET /api/exercises: the catalogue with form rules (thresholds table, FR-40). Static per release. A guest reads the
 * same catalogue from the bundle (shared/exercises), so guest mode makes no API call.
 */
export function useExercises() {
  const guest = useIsGuest();
  return useQuery({
    queryKey: ['exercises'],
    queryFn: guest
      ? (): Promise<ExerciseList> => Promise.resolve({ items: EXERCISES as ExerciseList['items'] })
      : api.getExercises,
    staleTime: 10 * 60_000,
  });
}

/** DELETE /api/me { code } (FR-49, CR-1.5). The caller ends the session on success. */
export function useDeleteAccount() {
  return useMutation({ mutationFn: (body: DeleteAccountRequest) => api.deleteAccount(body) });
}
