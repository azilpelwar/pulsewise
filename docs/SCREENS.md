# Screens

From SPEC.md §7 (UI-1–UI-9). Viewports: 375×812, 768×1024, 1280×720 for standard screens; Workout 1280×720 and
1440×900 (and 375×812 for its "laptop needed" message). Themes: light and dark following the system, with a toggle.
Shell: `AppShell` with nav Today · Plan · History · Settings, theme toggle, Log out. App name from `GET /api/config`.

| Id | Screen | Route | Who | API calls | Layout |
|---|---|---|---|---|---|
| UI-1 | Login | `/login` | visitor | `GET /api/config`, `POST /api/auth/login` | NarrowShell |
| UI-1 | Register | `/register` | visitor | `GET /api/config`, `POST /api/auth/register` | NarrowShell |
| UI-2 | Onboarding | `/onboarding` | user | `GET /api/me/profile`, `GET /api/coach/status`, `POST /api/me/safety`, `PUT /api/me/profile` | NarrowShell |
| UI-3 | Today | `/` | user | `GET /api/me/profile`, `GET /api/plans/active` (with `progress`), `POST /api/coach/plan`, `POST /api/sessions` | AppShell + PageShell |
| UI-4 | Plan | `/plan` | user | `GET /api/plans/active`, `POST /api/coach/plan` | AppShell + PageShell |
| UI-5 | Workout | `/workout/:sessionId` | user | `GET /api/sessions/:id`, `GET /api/exercises`, `GET /api/me/profile`, `PUT /api/me/profile` (voice prefs), `POST /api/sessions/:id/sets`, `POST /api/coach/next-set`, `POST /api/sessions/:id/complete`, `POST /api/auth/refresh` | **immersive: yes** |
| UI-6 | Set feedback | dialog in Workout | user | `POST /api/sessions/:id/sets`, `POST /api/coach/next-set` | Dialog |
| UI-7 | Session summary | `/sessions/:id` | user | `GET /api/sessions/:id`, `POST /api/coach/summary` | AppShell + PageShell |
| UI-8 | History | `/history` | user | `GET /api/sessions?limit=20&offset=n`, `DELETE /api/sessions/:id` | AppShell + PageShell |
| UI-9 | Settings | `/settings` | user | `GET/PUT /api/me/profile`, `GET /api/coach/status`, `GET /api/exercises` (thresholds), `DELETE /api/me` (last coach source from client memory) | AppShell + PageShell (narrow content) |

Navigation: signed-out users → `/login` (return path kept). After login: `/onboarding` until `onboardingComplete`,
else `/`. Log out clears the token and goes to `/login`. A 401 `UNAUTHENTICATED` from any call logs out (D-22). Unknown routes → not-found view.
Token: memory + `sessionStorage`; refreshed every 30 min.

## UI-1 Login / Register
- Lead: the form. Primary: Sign in / Create account. Link between the two.
- Fields: email (≤254, email format), password (8–128), invite code (1–64, only when `registrationMode` is `invite`).
  `closed`: Register shows "Registration is closed" with a link to Login, no form.
- States: loading config (skeleton), submitting (button loading), field errors (zod + API), API error `Alert`
  (`INVALID_CREDENTIALS`: "Email or password is incorrect"; `INVITE_REQUIRED`: "An invite code is required"; `INVITE_INVALID`: "This invite code
  isn't valid"; `REGISTRATION_CLOSED`: "Registration is closed"; `VALIDATION_ERROR`: field messages; `EMAIL_TAKEN`: "An account with this email already exists"; 429: "Too many attempts. Try again in N
  minutes"), success redirect.

## UI-2 Onboarding
- Lead: current step with "Step n of 3". Primary: Continue.
- Step 1 Safety notice (FR-2 text; adds "Your numeric set data (reps, effort, pain answer) is sent to <label> to
  plan your next set" when `/api/coach/status.sendsDataToProvider`). Checkbox "I understand and accept" required.
- Step 2 Readiness: 7 yes/no radio groups (FR-3). Any yes → `Alert` "Get clearance from a doctor first" and a
  required checkbox "I have clearance or accept the risk". Submit → `POST /api/me/safety`.
- Step 3 Profile (FR-4 fields and limits). Submit → `PUT /api/me/profile` → `/`.
- States: loading profile, saving, validation errors, API error with retry. Already-complete users skip to `/`.

## UI-3 Today
- Lead: today's session card (week n, session n, blocks with sets × reps/seconds). Primary: Start workout.
- Today's session = plan `progress` (D-20). Null index: weeks 1–3 "This week's sessions are done" with the next
  week's start date; week 4 "Plan complete" + "Create a new plan".
- Empty (no plan): `EmptyState` "No plan yet" + "Create my plan" (primary) → `POST /api/coach/plan`, button loading
  while the coach works. Safety not accepted → `Alert` with link to onboarding instead of Start.
- Error: `Alert` + Try again. Success: card + badge (`template` → "Template", else "Coach model").

## UI-4 Plan
- Lead: current week. Week tabs (`ChipGroup`) 1–4; each session a `Card` with its blocks. Source badge (`template` → "Template", else "Coach model"). Opens on `progress.currentWeek`.
- Primary: Regenerate plan → confirm `Dialog` ("This replaces your current plan") → `POST /api/coach/plan`.
- Empty: link to Today. Loading skeleton, error alert.

## UI-5 Workout (immersive)
- Lead: camera view with rep count. Primary: Start set / End set (one at a time).
- Layout: video + overlay canvas fill the area; top bar (`bg-ds-card`, hairline): "Leave workout" ghost button
  (top-left), exercise name, "Set n of m"; side panel (right, 320 px): big rep count (or hold timer), L/R for lunge,
  setup checklist, current cue text (`aria-live="polite"`), toggles (ghost, skeleton, developer overlay), mute,
  volume, voice picker, voice-input toggle, command buttons (Pause, Resume, End set, Too easy, Too hard, Pain).
  Visually hidden h1 "Workout".
- States: loading session; intro (FR-39 animated ghost demo, view, form points, "Start camera"); camera pending /
  denied / not found / in use / unsupported / insecure context (FR-7, FR-42, each own message); setup check;
  calibrating (2 s countdown); counting; paused (tracking lost "Can't see you clearly", stop rule dialog, voice
  "pause"); auto-end confirmation; camera disconnected (EC-7); tab hidden > 60 s → camera released, "Start camera" again
  (MED-1, D-24); rest timer; exercise done; all done (Finish → complete → summary); error alert.
  Width < 768 px: only "Workouts need a laptop or desktop camera in v1".
- Leaving stops every track, the frame loop and the model (NFR-7).

## UI-6 Set feedback (dialog)
- Lead: set summary (reps, partials, avg rep time, top issue as cue text). Primary: Continue.
- RPE 1–10 radio with labels (1–2 Very easy, 3–4 Easy, 5–6 Moderate, 7–8 Hard, 9 Very hard, 10 Max effort); pain
  radio (None / Mild discomfort / Pain). Continue saves the set then asks for the recommendation and shows it
  (targets, rest, message, "from <source>"); `stop_exercise` shows the fixed rest message.
- States: saving, save failed (kept locally, retry), loading recommendation, shown.

## UI-7 Session summary
- Lead: `StatCard` total reps (and sets, and total hold seconds). Per-exercise `DataTable` (sets, reps or hold seconds, partials, top issue, status). Coach bullets `Card` with source.
- Primary: Back to Today. Summary missing → generated once on open. Loading, error with retry, 404 view.
- Delete session (danger, confirm `Dialog`) → `DELETE /api/sessions/:id` → back to `/history` (D-41).

## UI-8 History
- Lead: session list (`DataTable` in `Card flush`): date (local time, links to the summary), session (week/day), exercises, sets, reps, status. 20 per page, Previous/Next shown only above 20.
- Row → `/sessions/:id`. Per-row ghost Delete → confirm `Dialog` → `DELETE`. Empty: "No workouts yet" + "Go to Today".

## UI-9 Settings
- Lead: profile form. Primary: Save. Sections (cards): Profile; Voice (mute, volume, voice, speak rep numbers);
  Camera (mirror front camera); Voice input (toggle + "In some browsers speech recognition audio is processed by the
  browser vendor's servers."); Where the coach runs (FR-47 label); Developer (model variant lite/full, show overlay,
  thresholds read-only table from `/api/exercises`, last coach source, live FPS note); Danger zone (Delete account →
  password dialog).
- States: loading, saving, saved (`Alert` success / toast), validation and API errors.
