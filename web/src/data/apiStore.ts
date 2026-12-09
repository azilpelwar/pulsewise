// WorkoutDataPort for a signed-in user: every call goes to the API through `api/client.ts` (docs/API.md shapes).
import { api } from '@/api/client';
import type { WorkoutDataPort } from './port';

export const apiStore: WorkoutDataPort = {
  kind: 'api',
  getSession: (id) => api.getSession(id),
  logSet: (sessionId, body) => api.logSet(sessionId, body),
  nextSet: (body) => api.nextSet(body),
  complete: (sessionId) => api.completeSession(sessionId),
  summarise: (sessionId) => api.summariseSession(sessionId),
  understand: (body, signal) => api.understand(body, signal),
};
