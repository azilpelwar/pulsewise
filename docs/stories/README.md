# Story cards

One card per slice (`/slice`) and per screen (`/ui-slice`), written by `/spec-to-plan`, extended by
`/change-request`. A card is the whole brief for its step: the coordinator builds subagent prompts from it, the gate
checks every criterion against its test, and `scripts/story-check.sh` (run by `make check`) keeps cards, spec and
tests in step. File name: `ST-nn-<name>.md`. This README is the format; it is not a card.

```markdown
# ST-03 · events · slice
Status: todo            <!-- todo | doing | done -->
Spec ids: FR-4, FR-5, API-3, API-4, AC-2
Goal: As an organiser, I can create and list my events, so that I can sell tickets for them.
Depends on: ST-01
Risk: 🔴 money/stock/auth/concurrency/expiry | 🟡 interpretation | 🟢 routine — <why>
Capabilities: api, db

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-03.1 | Given a signed-in organiser, when POST /events with a valid body, then 201 and the event with `id`, `name`, `startsAt` | SPEC.md:120 | test/events.test.ts › creates an event |
| ST-03.2 | Given a name over 120 chars, when POST /events, then 400 VALIDATION_ERROR | SPEC.md:122 | test/events.test.ts › rejects a long name |
| ST-03.3 | Given another user's event id, when GET /events/:id, then 404 | SPEC.md:131 | test/events.test.ts › hides other users' events |

## Interfaces
- Endpoints: POST /events, GET /events, GET /events/:id (docs/API.md §Events)
- Exports: `getEventForUpdate(client, id, userId): Promise<Event>` (used by ST-05 holds)
- Errors: EVENT_NOT_FOUND
- Jobs / model calls / media: none

## Data
- migrations/003_events.sql: `events(id uuid pk, user_id fk, name text ≤120, starts_at timestamptz, ...)`

## Files
- Writes: src/modules/events/**, test/events.test.ts, migrations/003_events.sql
- Shared lines: src/app.ts (route), src/lib/errors.ts (EVENT_NOT_FOUND)
- @covers: events

## Out of scope
- Editing and cancelling events (ST-07).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.
```

Rules:
- One row per testable rule. The Test column is `<file> › <test name>`: the name must appear in that file once the
  card is `done` (story-check verifies it). A criterion with no test is not a criterion.
- Screen cards: criteria for loading, empty, error and success, the main flow, one failure path, axe and
  `expectNoOverflow` at every viewport; Test points at the component test or the e2e spec.
- Abuse criteria (from SPEC.md AB-n or the defaults in `harness/rules/abuse.md`, logged in docs/DECISIONS.md) go on
  the card that builds the feature: `Given a user at the daily model quota, when POST /summaries, then 429 QUOTA_EXCEEDED`,
  `Given an off-topic request, when POST /assistant, then the scope refusal and no model call`.
- LLM criteria name the recorded-adapter test and, for quality, the eval (`test/evals/<use>.eval.ts`).
- Change requests add rows `CR-n.k` to the cards they touch (or a new card), with the same columns.
