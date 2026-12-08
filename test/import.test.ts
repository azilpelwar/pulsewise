// @covers import, sessions, profile, safety, plans
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const profile = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};
const noAnswers = {
  heartCondition: false,
  chestPain: false,
  dizziness: false,
  boneJointProblem: false,
  bloodPressureMedication: false,
  otherReason: false,
  pregnant: false,
};

const squatSet = (over: Record<string, unknown> = {}) => ({
  clientId: randomUUID(),
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 8,
  repsDone: 8,
  repsLeft: null,
  repsRight: null,
  partialReps: 0,
  holdSeconds: 0,
  avgRepMs: 2100,
  topFormIssue: null,
  reps: [{ durationMs: 2050, minAngle: 92.5, maxAngle: 171.0, rules: [] }],
  rpe: 6,
  pain: 'none',
  ...over,
});

/** A guest session as the browser keeps it: one exercise, chosen from home (CR-1.18). */
const guestSession = (over: Record<string, unknown> = {}) => ({
  clientId: randomUUID(),
  status: 'completed',
  startedAt: '2026-12-08T09:00:00.000Z',
  completedAt: '2026-12-08T09:10:00.000Z',
  blocks: [{ exerciseId: 'squat', sets: 2, targetReps: 8, restSeconds: 60 }],
  summary: { bullets: ['You did 16 squats.'] },
  sets: [squatSet(), squatSet({ setNumber: 2, repsDone: 7, rpe: 7 })],
  ...over,
});

let app: FastifyInstance;

beforeAll(async () => {
  await resetDb();
  app = await makeApp({
    REGISTRATION_MODE: 'open',
    RATE_LIMIT_MAX: '100000',
    COACH_USER_MINUTE_LIMIT: '100',
    COACH_USER_HOURLY_LIMIT: '100',
  });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const importData = (token: string, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/api/me/import',
    headers: authHeader(token),
    payload: payload as object,
  });

describe('POST /api/me/import', () => {
  it('imports guest data once and keeps server profile fields', async () => {
    const u = await createUser(app);
    const h = authHeader(u.token);
    // The account already has a profile without height: the name and goal stay, the height is filled.
    await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: h,
      payload: { ...profile, settings: { camera: { mirror: false } } },
    });
    const s1 = guestSession();
    const s2 = guestSession({ status: 'in_progress', completedAt: null, summary: null, sets: [squatSet()] });
    const body = {
      profile: {
        ...profile,
        displayName: 'Guest',
        goal: 'strength',
        heightCm: 170,
        settings: { camera: { mirror: true }, voiceInput: { enabled: false } },
      },
      safety: { accepted: true, answers: noAnswers },
      sessions: [s1, s2],
    };

    const res = await importData(u.token, body);
    expect(res.statusCode, res.body).toBe(200);
    const out = res.json();
    expect(Object.keys(out).sort()).toEqual(['profileFieldsFilled', 'safetyImported', 'sessions']);
    expect(out.safetyImported).toBe(true);
    expect(out.profileFieldsFilled).toEqual(['heightCm', 'settings']);
    expect(out.sessions).toEqual([
      { clientId: s1.clientId, id: expect.any(String), imported: true },
      { clientId: s2.clientId, id: expect.any(String), imported: true },
    ]);

    const me = (await app.inject({ method: 'GET', url: '/api/me/profile', headers: h })).json();
    expect(me).toMatchObject({
      displayName: 'Ana',
      goal: 'general_fitness',
      heightCm: 170,
      settings: { camera: { mirror: false }, voiceInput: { enabled: false } },
      onboardingComplete: true,
    });

    const list = (await app.inject({ method: 'GET', url: '/api/sessions', headers: h })).json();
    expect(list.total).toBe(2);
    const detail = (
      await app.inject({ method: 'GET', url: `/api/sessions/${out.sessions[0].id}`, headers: h })
    ).json();
    expect(detail).toMatchObject({
      planId: null,
      week: null,
      sessionIndex: null,
      status: 'completed',
      completedAt: '2026-12-08T09:10:00.000Z',
      summary: { bullets: ['You did 16 squats.'], source: 'rules' },
    });
    expect(detail.sets.map((s: { setNumber: number }) => s.setNumber)).toEqual([1, 2]);
    expect(Object.keys(detail.sets[0])).not.toContain('clientId');

    // The same batch again (a retry, or a second tab) adds nothing and changes nothing.
    const again = await importData(u.token, body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({
      sessions: out.sessions.map((s: object) => ({ ...s, imported: false })),
      profileFieldsFilled: [],
      safetyImported: false,
    });
    const counts = await testPool().query(
      `SELECT (SELECT count(*)::int FROM sessions WHERE user_id = $1) AS sessions,
              (SELECT count(*)::int FROM set_logs WHERE user_id = $1) AS sets,
              (SELECT count(*)::int FROM safety_acceptances WHERE user_id = $1) AS safety`,
      [u.user.id],
    );
    expect(counts.rows[0]).toEqual({ sessions: 2, sets: 3, safety: 1 });

    // A new account with no profile gets the whole guest profile.
    const fresh = await createUser(app);
    const first = await importData(fresh.token, { profile: body.profile, sessions: [] });
    expect(first.statusCode).toBe(200);
    expect(first.json().profileFieldsFilled).toEqual([
      'displayName',
      'experience',
      'goal',
      'daysPerWeek',
      'sessionMinutes',
      'heightCm',
      'settings',
    ]);
    // Another user's client ids are their own: the same ids import again for this user.
    const other = await importData(fresh.token, { sessions: [s1] });
    expect(other.json().sessions[0]).toMatchObject({ clientId: s1.clientId, imported: true });
    expect(other.json().sessions[0].id).not.toBe(out.sessions[0].id);
  });

  it('validates imports like the live endpoints', async () => {
    const u = await createUser(app);
    const bad = (payload: unknown) => importData(u.token, payload);
    const cases: [string, unknown][] = [
      ['set with RPE 11', { sessions: [guestSession({ sets: [squatSet({ rpe: 11 })] })] }],
      ['set with 201 reps', { sessions: [guestSession({ sets: [squatSet({ repsDone: 201 })] })] }],
      ['set setNumber 6', { sessions: [guestSession({ sets: [squatSet({ setNumber: 6 })] })] }],
      [
        'set without targetReps',
        { sessions: [guestSession({ sets: [squatSet({ targetReps: undefined })] })] },
      ],
      [
        'set for an exercise not in the session',
        { sessions: [guestSession({ sets: [squatSet({ exerciseId: 'pushup', targetReps: 6 })] })] },
      ],
      [
        'set rule of another exercise',
        { sessions: [guestSession({ sets: [squatSet({ topFormIssue: 'hips_sag' })] })] },
      ],
      ['set without clientId', { sessions: [guestSession({ sets: [squatSet({ clientId: undefined })] })] }],
      ['session clientId not a uuid', { sessions: [guestSession({ clientId: 'abc' })] }],
      [
        'unknown exercise block',
        {
          sessions: [
            guestSession({ blocks: [{ exerciseId: 'burpee', sets: 2, targetReps: 8, restSeconds: 60 }] }),
          ],
        },
      ],
      [
        'reps outside FR-31 bounds',
        {
          sessions: [
            guestSession({ blocks: [{ exerciseId: 'squat', sets: 2, targetReps: 50, restSeconds: 60 }] }),
          ],
        },
      ],
      [
        'hold target on a reps exercise',
        {
          sessions: [
            guestSession({ blocks: [{ exerciseId: 'squat', sets: 2, targetSeconds: 20, restSeconds: 60 }] }),
          ],
        },
      ],
      ['completed without completedAt', { sessions: [guestSession({ completedAt: null })] }],
      [
        'completedAt before startedAt',
        { sessions: [guestSession({ completedAt: '2026-12-08T08:00:00.000Z' })] },
      ],
      ['profile with daysPerWeek 9', { profile: { ...profile, daysPerWeek: 9 }, sessions: [] }],
      ['safety not accepted', { safety: { accepted: false, answers: noAnswers }, sessions: [] }],
      ['6 sessions', { sessions: Array.from({ length: 6 }, () => guestSession()) }],
      [
        '26 sets',
        {
          sessions: [
            guestSession({
              sets: Array.from({ length: 26 }, (_, i) => squatSet({ setNumber: 1 + (i % 5) })),
            }),
          ],
        },
      ],
      ['sessions not an array', { sessions: 'x' }],
    ];
    for (const [name, payload] of cases) {
      const res = await bad(payload);
      expect(res.statusCode, name).toBe(400);
      expect(res.json().error.code, name).toBe('VALIDATION_ERROR');
    }

    const yes = await bad({
      safety: { accepted: true, answers: { ...noAnswers, chestPain: true } },
      sessions: [guestSession()],
    });
    expect(yes.statusCode).toBe(422);
    expect(yes.json().error.code).toBe('CLEARANCE_REQUIRED');
    // Nothing of a refused import is kept.
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
      u.user.id,
    ]);
    expect(rows[0].n).toBe(0);

    const ok = await bad({
      safety: { accepted: true, answers: { ...noAnswers, chestPain: true }, clearanceAcknowledged: true },
      sessions: [],
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().safetyImported).toBe(true);

    for (const headers of [{}, { authorization: 'Bearer not-a-token' }]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/me/import',
        headers,
        payload: { sessions: [] },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHENTICATED');
    }

    // Unknown fields are stripped: a client cannot set the owner, the plan or the source.
    const s = guestSession({ userId: randomUUID(), planId: randomUUID(), source: 'app', id: randomUUID() });
    const stripped = await bad({ sessions: [s] });
    expect(stripped.statusCode).toBe(200);
    const row = await testPool().query(
      'SELECT user_id, plan_id, source, id FROM sessions WHERE client_id = $1',
      [s.clientId],
    );
    expect(row.rows[0]).toMatchObject({ user_id: u.user.id, plan_id: null, source: 'guest_import' });
    expect(row.rows[0].id).toBe(stripped.json().sessions[0].id);

    // A deleted account's token cannot import.
    await testPool().query('DELETE FROM users WHERE id = $1', [u.user.id]);
    const gone = await bad({ sessions: [guestSession()] });
    expect(gone.statusCode).toBe(401);
  });

  it('imports a batch once under concurrency', async () => {
    const u = await createUser(app);
    const batch = { sessions: [guestSession(), guestSession(), guestSession()] };
    const res = await Promise.all(Array.from({ length: 20 }, () => importData(u.token, batch)));
    for (const r of res) expect(r.statusCode, r.body).toBe(200);
    const imported = res.flatMap((r) => r.json().sessions.filter((s: { imported: boolean }) => s.imported));
    expect(imported).toHaveLength(3);
    const ids = new Set(res.flatMap((r) => r.json().sessions.map((s: { id: string }) => s.id)));
    expect(ids.size).toBe(3);
    const counts = await testPool().query(
      `SELECT (SELECT count(*)::int FROM sessions WHERE user_id = $1) AS sessions,
              (SELECT count(*)::int FROM set_logs WHERE user_id = $1) AS sets`,
      [u.user.id],
    );
    expect(counts.rows[0]).toEqual({ sessions: 3, sets: 6 });
  });

  it('caps imported sessions at 50 per account, counting a re-sent session once', async () => {
    const u = await createUser(app);
    const sent: ReturnType<typeof guestSession>[] = [];
    for (let i = 0; i < 10; i++) {
      const batch = Array.from({ length: 5 }, () => guestSession());
      sent.push(...batch);
      const r = await importData(u.token, { sessions: batch });
      expect(r.statusCode, r.body).toBe(200);
    }
    // A retry of sessions already imported is still fine at the cap.
    const again = await importData(u.token, { sessions: sent.slice(0, 5) });
    expect(again.statusCode).toBe(200);
    expect(again.json().sessions.every((x: { imported: boolean }) => !x.imported)).toBe(true);
    // One more new session is refused, and nothing of that batch is written.
    const extra = guestSession();
    const over = await importData(u.token, { sessions: [sent[5], extra] });
    expect(over.statusCode).toBe(422);
    expect(over.json().error.code).toBe('IMPORT_LIMIT_REACHED');
    const n = await testPool().query(
      "SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND source = 'guest_import'",
      [u.user.id],
    );
    expect(n.rows[0].n).toBe(50);
  });

  it('refuses a body over about 5 × 50 KB with 413', async () => {
    const u = await createUser(app);
    const reps = Array.from({ length: 200 }, () => ({
      durationMs: 123456.789,
      minAngle: 92.123456,
      maxAngle: 171.123456,
      rules: [],
    }));
    const big = Array.from({ length: 5 }, () =>
      guestSession({
        blocks: [{ exerciseId: 'squat', sets: 5, targetReps: 8, restSeconds: 60 }],
        sets: Array.from({ length: 5 }, (_, i) => squatSet({ setNumber: i + 1, reps })),
      }),
    );
    expect(JSON.stringify({ sessions: big }).length).toBeGreaterThan(300 * 1024);
    const res = await importData(u.token, { sessions: big });
    expect(res.statusCode).toBe(413);
  });

  it('merges guest settings into an existing profile within the 8 KB cap, and imports settings alone', async () => {
    const u = await createUser(app);
    const h = authHeader(u.token);
    await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: h,
      payload: { ...profile, settings: { voice: { muted: true, voiceName: 'x'.repeat(100) } } },
    });
    // Settings alone (no guest profile): a missing key is filled, a key the account has is kept.
    const alone = await importData(u.token, {
      settings: { voice: { muted: false }, camera: { mirror: false } },
      sessions: [],
    });
    expect(alone.statusCode, alone.body).toBe(200);
    expect(alone.json().profileFieldsFilled).toEqual(['settings']);
    const p = (await app.inject({ method: 'GET', url: '/api/me/profile', headers: h })).json();
    expect(p.settings.voice.muted).toBe(true);
    expect(p.settings.camera).toEqual({ mirror: false });

    // Without a profile on either side, settings have nowhere to go: no error, nothing filled.
    const v = await createUser(app);
    const none = await importData(v.token, { settings: { camera: { mirror: false } }, sessions: [] });
    expect(none.statusCode).toBe(200);
    expect(none.json().profileFieldsFilled).toEqual([]);

    // Over the cap: a guest settings value larger than 8 KB is refused like PUT /me/profile.
    const tooBig = await importData(u.token, {
      settings: { voice: { voiceName: 'y'.repeat(100) }, junk: 'z'.repeat(9000) },
      sessions: [],
    });
    expect(tooBig.statusCode).toBe(400);
  });

  it('adds sets that another tab saved to a session imported earlier', async () => {
    const u = await createUser(app);
    const first = guestSession({
      status: 'in_progress',
      completedAt: null,
      summary: null,
      sets: [squatSet()],
    });
    expect((await importData(u.token, { sessions: [first] })).statusCode).toBe(200);
    const later = {
      ...first,
      status: 'completed',
      completedAt: '2026-12-08T09:10:00.000Z',
      sets: [first.sets[0], squatSet({ setNumber: 2, rpe: 8 })],
    };
    const res = await importData(u.token, { sessions: [later] });
    expect(res.statusCode).toBe(200);
    expect(res.json().sessions[0].imported).toBe(false);
    const row = await testPool().query(
      `SELECT s.status, (SELECT count(*)::int FROM set_logs l WHERE l.session_id = s.id) AS sets
       FROM sessions s WHERE s.user_id = $1 AND s.client_id = $2`,
      [u.user.id, first.clientId],
    );
    expect(row.rows[0]).toEqual({ status: 'completed', sets: 2 });
  });

  it('keeps pre-import sessions working after the migration', async () => {
    const u = await createUser(app);
    const h = authHeader(u.token);
    await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
    await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: h,
      payload: { accepted: true, answers: noAnswers },
    });
    const plan = (await app.inject({ method: 'POST', url: '/api/coach/plan', headers: h })).json();
    // A session started from the plan (as before migration 008): plan id set, no client id, source app.
    const started = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: h,
      payload: { planId: plan.id, week: 1, sessionIndex: 0 },
    });
    expect(started.statusCode).toBe(201);
    const old = started.json();
    expect(old).toMatchObject({ planId: plan.id, week: 1, sessionIndex: 0 });
    const raw = await testPool().query('SELECT client_id, source FROM sessions WHERE id = $1', [old.id]);
    expect(raw.rows[0]).toEqual({ client_id: null, source: 'app' });

    const imp = await importData(u.token, { sessions: [guestSession()] });
    const importedId = imp.json().sessions[0].id;

    const list = (await app.inject({ method: 'GET', url: '/api/sessions', headers: h })).json();
    expect(list.items).toHaveLength(2);
    const byId = Object.fromEntries(list.items.map((i: { id: string }) => [i.id, i]));
    expect(byId[old.id]).toMatchObject({ week: 1, sessionIndex: 0 });
    expect(byId[importedId]).toMatchObject({
      week: null,
      sessionIndex: null,
      exerciseIds: ['squat'],
      setCount: 2,
    });

    const block = old.blocks[0] as { exerciseId: string; targetReps?: number; targetSeconds?: number };
    const set = {
      exerciseId: block.exerciseId,
      setNumber: 1,
      ...(block.targetSeconds !== undefined
        ? { targetSeconds: block.targetSeconds }
        : { targetReps: block.targetReps }),
      repsDone: 5,
      partialReps: 0,
      holdSeconds: block.targetSeconds ?? 0,
      avgRepMs: 1000,
      topFormIssue: null,
      reps: [],
      rpe: 5,
      pain: 'none',
    };
    const logged = await app.inject({
      method: 'POST',
      url: `/api/sessions/${old.id}/sets`,
      headers: h,
      payload: set,
    });
    expect(logged.statusCode, logged.body).toBe(201);
    const done = await app.inject({ method: 'POST', url: `/api/sessions/${old.id}/complete`, headers: h });
    expect(done.statusCode).toBe(200);
    // Plan progress counts the plan session, never the imported one.
    const active = (await app.inject({ method: 'GET', url: '/api/plans/active', headers: h })).json();
    expect(active.weeks[0].sessions[0]).toBeDefined();
    const loaded = await app.inject({ method: 'GET', url: `/api/sessions/${old.id}`, headers: h });
    expect(loaded.json()).toMatchObject({ planId: plan.id, status: 'completed' });
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/sessions/${old.id}`, headers: h })).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/sessions/${importedId}`, headers: h })).statusCode,
    ).toBe(204);

    // The database refuses a half-set plan reference (all three or none).
    await expect(
      testPool().query(
        `INSERT INTO sessions (user_id, plan_id, week, session_index) VALUES ($1, $2, NULL, NULL)`,
        [u.user.id, plan.id],
      ),
    ).rejects.toThrow(/sessions_plan_all_or_none/);
  });
});
