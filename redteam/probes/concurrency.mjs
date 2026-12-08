// Concurrency: parallel duplicate set, two plans at once (EC-10), idempotent complete (API-13).
import { getUsers } from './_setup.mjs';

export default async function (ctx) {
  const { A, flow } = await getUsers(ctx);
  if (!A.ok || !flow.planId) { ctx.skip('concurrency probes', 'no user/plan from setup (likely AB-3 signup rate limit)'); return; }
  const H = { authorization: 'Bearer ' + A.token };

  // Parallel duplicate set -> exactly one 201, the rest 409 (DM-6 unique, EC-9)
  const pid = (await ctx.req('GET', '/plans/active', { headers: H })).json?.id || flow.planId;
  const ses = await ctx.req('POST', '/sessions', { headers: H, body: { planId: pid, week: 2, sessionIndex: 0 } });
  const sid = ses.json?.id;
  if (sid) {
    const set = { exerciseId: 'glute_bridge', setNumber: 1, targetReps: 10, repsDone: 10, partialReps: 0, holdSeconds: 0, avgRepMs: 2000, topFormIssue: null, reps: [], rpe: 5, pain: 'none' };
    const N = 25;
    const results = await Promise.all(Array.from({ length: N }, () => ctx.req('POST', `/sessions/${sid}/sets`, { headers: H, body: set }).then((r) => r.status)));
    const ok = results.filter((s) => s === 201).length;
    const dup = results.filter((s) => s === 409).length;
    ctx.check('EC-9 parallel duplicate set', ok === 1 && ok + dup === N, `exactly 1x201 + ${N - 1}x409 SET_EXISTS (EC-9/DM-6)`, `201=${ok} 409=${dup} other=${N - ok - dup}`, 577);

    // Idempotent complete (API-13): two parallel completes, both 200, same completedAt
    const comps = await Promise.all([ctx.req('POST', `/sessions/${sid}/complete`, { headers: H }), ctx.req('POST', `/sessions/${sid}/complete`, { headers: H })]);
    const both200 = comps.every((c) => c.status === 200 && c.json?.status === 'completed');
    const same = comps[0].json?.completedAt === comps[1].json?.completedAt;
    ctx.check('API-13 complete idempotent', both200 && same, '200 completed, same completedAt on repeat (API-13)', `status ${comps.map((c) => c.status)} sameCompletedAt=${same}`, 378);
  } else ctx.skip('EC-9 duplicate set', 'could not create session');

  // EC-10: three POST /coach/plan at once -> no crash, exactly one active plan afterwards
  const plans = await Promise.all([0, 1, 2].map(() => ctx.req('POST', '/coach/plan', { headers: H, body: {} })));
  const codes = plans.map((p) => p.status);
  const noServerError = codes.every((c) => c !== 500);
  const act = await ctx.req('GET', '/plans/active', { headers: H });
  const oneActive = act.status === 200 && typeof act.json?.id === 'string';
  // Accept 201 or 429 (rate limited) as non-error outcomes
  const sane = noServerError && oneActive && codes.every((c) => c === 201 || c === 429);
  ctx.check('EC-10 one active plan under race', sane, 'no 500; exactly one active plan (EC-10)', `codes ${codes} active=${oneActive}`, 578);
}
