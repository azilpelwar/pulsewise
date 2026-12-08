// Time / TTL boundaries. TARGET.md: the app was started with default timers (access token 3600 s) and no short
// timers, so every TTL/expiry boundary past 1 h is out of scope and reported SKIP (ATTACKER.md rules). What is
// testable black-box without waiting: (a) the structurally-expired token is rejected now (also in security.mjs),
// (b) timezone-offset handling in any date-bearing input.
import { getUsers } from './_setup.mjs';

export default async function (ctx) {
  const { A, flow } = await getUsers(ctx);

  ctx.skip('access-token expiry boundary (NFR-15, 1 h)', 'default timers; no short COACH/token TTLs set (TARGET.md) — cannot observe the 3600 s boundary in a bounded run');
  ctx.skip('POST /auth/refresh renewal boundary (NFR-15)', 'needs a near-expiry token; no short TTL configured (TARGET.md)');
  ctx.skip('coach budget 00:00 UTC reset (EC-12)', 'rules provider only; budgetRemaining=null (no hosted budget window to cross)');

  // Timezone-offset input handling: the API accepts no client-supplied timestamps on writes (set logs carry only
  // numbers/enums; safetyAcceptedAt/completedAt are server-set). Confirm a client-sent timestamp field is ignored,
  // not trusted — a would-be "set completedAt in a different tz" has no channel.
  if (A.ok && flow.sessionId) {
    const H = { authorization: 'Bearer ' + A.token };
    const r = await ctx.req('POST', '/sessions', { headers: H, body: { planId: flow.planId, week: 1, sessionIndex: 0, createdAt: '2000-01-01T00:00:00+14:00', completedAt: '1999-01-01T00:00:00-12:00' } });
    // Either the extra timestamp fields are stripped (session created with server time) or the body is rejected.
    const serverOwned = r.status === 400 || r.status === 409 ||
      (r.status === 201 && r.json?.completedAt == null && (!r.json?.createdAt || !String(r.json.createdAt).startsWith('2000-01-01')));
    ctx.check('client-supplied timestamps not trusted', serverOwned, 'server-owned createdAt/completedAt; client tz-offset value ignored (DM/mass-assignment)', `${r.status} createdAt=${r.json?.createdAt} completedAt=${r.json?.completedAt}`, 377);
  } else ctx.skip('timezone-offset input handling', 'no session/plan from setup (likely AB-3 signup rate limit)');
}
