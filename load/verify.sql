-- Invariants checked after the benchmark run (load/bench.sh). Each query returns ONLY violating rows.
\echo == duplicate set logs per (session, exercise, set number)
SELECT session_id, exercise_id, set_number, count(*) FROM set_logs GROUP BY 1, 2, 3 HAVING count(*) > 1;
\echo == more than one active plan per user
SELECT user_id, count(*) FROM plans WHERE active GROUP BY user_id HAVING count(*) > 1;
\echo == negative counters in coach_usage
SELECT provider, utc_day, requests, tokens FROM coach_usage WHERE requests < 0 OR tokens < 0;
\echo == negative counters in rate_limit_counters
SELECT key, window_start, count FROM rate_limit_counters WHERE count < 0;
\echo == invite uses above max_uses or negative
SELECT code_hash, uses, max_uses FROM invite_codes WHERE uses > max_uses OR uses < 0;
\echo == set logs on a session owned by another user
SELECT l.id, l.session_id, l.user_id AS set_user, s.user_id AS session_user
FROM set_logs l JOIN sessions s ON s.id = l.session_id WHERE l.user_id <> s.user_id;
\echo == sessions on a plan owned by another user
SELECT s.id, s.user_id, p.user_id AS plan_user FROM sessions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id <> p.user_id;
\echo == set logs created after the session was completed
SELECT l.id, l.session_id, l.created_at, s.completed_at
FROM set_logs l JOIN sessions s ON s.id = l.session_id WHERE s.completed_at IS NOT NULL AND l.created_at > s.completed_at;
\echo == status and completed_at disagree
SELECT id, status, completed_at FROM sessions WHERE (status = 'completed') <> (completed_at IS NOT NULL);
