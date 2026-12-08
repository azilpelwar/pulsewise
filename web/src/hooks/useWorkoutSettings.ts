import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProfileSettings, ProfileUpdate } from '@/api/types';
import { readVoiceSettings, type VoiceSettings } from '@/vision/voice';
import { useProfile, useSaveProfile } from './useProfile';

export interface WorkoutSettings {
  voice: VoiceSettings;
  mirror: boolean;
  voiceInput: boolean;
  showOverlay: boolean;
  pushupVariant: 'full' | 'knees';
}

export interface WorkoutSettingsPatch {
  voice?: Partial<VoiceSettings>;
  voiceInput?: boolean;
}

/** Changes made in a burst (a volume slider) go out as one PUT after this long. */
const SAVE_DELAY_MS = 400;

/**
 * The profile's Workout-related settings (FR-25, FR-26, D-19, FR-40), with changes applied at once on screen and saved
 * to the profile (`PUT /api/me/profile`, which takes the whole profile) shortly after.
 */
export function useWorkoutSettings() {
  const profile = useProfile();
  const save = useSaveProfile();
  const [patch, setPatch] = useState<WorkoutSettingsPatch>({});
  const saveRef = useRef(save.mutate);
  const latest = useRef<{ profile: typeof profile.data; patch: WorkoutSettingsPatch }>({
    profile: undefined,
    patch: {},
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);

  useEffect(() => {
    saveRef.current = save.mutate;
    latest.current = { profile: profile.data, patch };
  });

  const settings = useMemo<WorkoutSettings>(() => {
    const s = (profile.data?.settings ?? {}) as ProfileSettings;
    return {
      voice: { ...readVoiceSettings(s.voice), ...patch.voice },
      mirror: s.camera?.mirror ?? true,
      // CR-1.14: voice input is on unless the user turned it off.
      voiceInput: patch.voiceInput ?? s.voiceInput?.enabled ?? true,
      showOverlay: s.developer?.showOverlay ?? false,
      pushupVariant: s.exercise?.pushupVariant ?? 'full',
    };
  }, [profile.data, patch]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    const { profile: p, patch: pt } = latest.current;
    if (!p || p.displayName === null || !p.experience || !p.goal || !p.daysPerWeek || !p.sessionMinutes)
      return;
    dirty.current = false;
    const base = (p.settings ?? {}) as ProfileSettings;
    const body: ProfileUpdate = {
      displayName: p.displayName,
      experience: p.experience as ProfileUpdate['experience'],
      goal: p.goal as ProfileUpdate['goal'],
      daysPerWeek: p.daysPerWeek,
      sessionMinutes: p.sessionMinutes,
      heightCm: p.heightCm,
      weightKg: p.weightKg,
      settings: {
        ...base,
        voice: { ...readVoiceSettings(base.voice), ...pt.voice },
        ...(pt.voiceInput !== undefined ? { voiceInput: { enabled: pt.voiceInput } } : {}),
      },
    };
    saveRef.current(body);
  }, []);

  const update = useCallback(
    (next: WorkoutSettingsPatch) => {
      dirty.current = true;
      setPatch((cur) => {
        const merged = { ...cur, ...next, voice: { ...cur.voice, ...next.voice } };
        latest.current = { ...latest.current, patch: merged };
        return merged;
      });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  // Leaving the screen saves what is still waiting.
  useEffect(() => flush, [flush]);

  return { settings, update, ready: !profile.isPending, saving: save.isPending };
}
