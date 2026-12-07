// Copied from docs/API.md. Field names must match exactly.

/** GET /api/healthz */
export interface Healthz {
  status: 'ok';
}

/** Error shape used by every route. */
export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown[] };
}
