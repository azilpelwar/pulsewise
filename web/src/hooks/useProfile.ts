import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { DeleteAccountRequest, Profile, ProfileUpdate, SafetyRequest } from '@/api/types';

export const PROFILE_KEY = ['profile'] as const;

/** GET /api/me/profile. */
export function useProfile() {
  return useQuery({ queryKey: PROFILE_KEY, queryFn: api.getProfile });
}

/** PUT /api/me/profile. The answer (the full profile) replaces the cached one. */
export function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ProfileUpdate) => api.saveProfile(body),
    onSuccess: (profile: Profile) => qc.setQueryData(PROFILE_KEY, profile),
  });
}

/** POST /api/me/safety. Refetches the profile, since safetyAcceptedAt changes. */
export function useAcceptSafety() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SafetyRequest) => api.acceptSafety(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: PROFILE_KEY }),
  });
}

/** GET /api/coach/status: whether numeric set data leaves the server (FR-2, FR-47). */
export function useCoachStatus() {
  return useQuery({ queryKey: ['coach-status'], queryFn: api.coachStatus });
}

/** GET /api/exercises: the catalogue with form rules (thresholds table, FR-40). Static per release. */
export function useExercises() {
  return useQuery({ queryKey: ['exercises'], queryFn: api.getExercises, staleTime: 10 * 60_000 });
}

/** DELETE /api/me (FR-49). The caller logs out on success. */
export function useDeleteAccount() {
  return useMutation({ mutationFn: (body: DeleteAccountRequest) => api.deleteAccount(body) });
}
