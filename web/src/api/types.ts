// Copied from docs/API.md. Field names must match exactly.

/** GET /api/healthz */
export interface Healthz {
  status: 'ok';
}

/** Error shape used by every route. */
export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown[] };
}

/** GET /api/config */
export type RegistrationMode = 'open' | 'invite' | 'closed';
export interface AppConfig {
  appName: string;
  registrationMode: RegistrationMode;
}

/** Shared by register and login responses. */
export interface AuthUser {
  id: string;
  email: string;
  createdAt: string;
}

/** POST /api/auth/register */
export interface RegisterRequest {
  email: string;
  password: string;
  inviteCode?: string | null;
}

/** POST /api/auth/login */
export interface LoginRequest {
  email: string;
  password: string;
}

/** 201 from register, 200 from login. */
export interface AuthResponse {
  token: string;
  user: AuthUser;
}

/** POST /api/auth/refresh */
export interface RefreshResponse {
  token: string;
}

/** GET /api/me/profile (the fields the auth flow needs; the rest are in docs/API.md). */
export interface Profile {
  displayName: string | null;
  experience: string | null;
  goal: string | null;
  daysPerWeek: number | null;
  sessionMinutes: number | null;
  heightCm: number | null;
  weightKg: number | null;
  settings: Record<string, unknown>;
  safetyAcceptedAt: string | null;
  onboardingComplete: boolean;
}
