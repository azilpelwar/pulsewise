# Screens

From SPEC.md §7 (UI-1–UI-9). Viewports: 375×812, 768×1024, 1280×720 for standard screens; Workout 1280×720 and
1440×900 (and 375×812 for its "laptop needed" message). Themes: light and dark following the system, with a toggle.
Shell: `AppShell` with nav Today · Plan · History · Settings (a guest's Today links to `/start`, CR-2.2), theme
toggle, Sign out (signed in) or Sign in (guest), and a footer on every shell page linking About · Privacy ·
Disclaimer · Credits (also under the Login card) [CR-2.3]. Name: **Pulsewise** (`web/src/brand.ts`; the API's
`GET /api/config` `appName` defaults to the same, CR-2.1). Tab title per route: `<Page> · Pulsewise`, just
`Pulsewise` on the landing page (route `handle.title`, `DocumentTitle`).

| Id | Screen | Route | Who | API calls | Layout |
|---|---|---|---|---|---|
| UI-1 | Login | `/login` | anyone | `GET /api/config`, `POST /api/auth/email/start`, `POST /api/auth/email/verify`, `POST /api/me/import` | NarrowShell |
| UI-1 | Login link | `/login/link#token=…` | anyone | `POST /api/auth/email/verify`, `POST /api/me/import` | NarrowShell |
| UI-1 | Register | `/register` | anyone | none: redirects to `/login` (CR-1.3) | — |
| UI-2 | Onboarding | `/onboarding` | user | `GET /api/me/profile`, `GET /api/coach/status`, `POST /api/me/safety`, `PUT /api/me/profile` | NarrowShell |
| UI-10 | Landing [CR-2.2] | `/` (guest) | anyone not signed in | none (only the shell's `GET /api/config` and the 401 refresh) | AppShell + PageShell |
| UI-3 | Today (guest picker) | `/start` | guest (a user is sent to `/`) | none (browser store) | AppShell + PageShell |
| UI-11 | About · Privacy · Disclaimer · Credits [CR-2.3] | `/about`, `/privacy`, `/disclaimer`, `/credits` | anyone | none | AppShell + PageShell (text column) |
| UI-3 | Today | `/` | user | `GET /api/me/profile`, `GET /api/plans/active` (with `progress`), `POST /api/coach/plan`, `POST /api/sessions` | AppShell + PageShell |
| UI-4 | Plan | `/plan` | user | `GET /api/plans/active`, `POST /api/coach/plan` | AppShell + PageShell |
| UI-5 | Workout | `/workout/:sessionId` | user | `GET /api/sessions/:id`, `GET /api/exercises`, `GET /api/me/profile`, `PUT /api/me/profile` (voice prefs), `POST /api/sessions/:id/sets`, `POST /api/coach/next-set`, `POST /api/sessions/:id/complete`, `POST /api/auth/refresh` | **immersive: yes** |
| UI-6 | Set feedback | dialog in Workout | user | `POST /api/sessions/:id/sets`, `POST /api/coach/next-set` | Dialog |
| UI-7 | Session summary | `/sessions/:id` | user | `GET /api/sessions/:id`, `POST /api/coach/summary` | AppShell + PageShell |
| UI-8 | History | `/history` | user | `GET /api/sessions?limit=20&offset=n`, `DELETE /api/sessions/:id` | AppShell + PageShell |
| UI-9 | Settings | `/settings` | user | `GET/PUT /api/me/profile`, `GET /api/coach/status`, `GET /api/exercises` (thresholds), `DELETE /api/me` (last coach source from client memory) | AppShell + PageShell (narrow content) |
| UI-12 | Phone camera [CR-4] | `/camera#<token>` | anyone with the code, on a phone | `POST /api/camera-links/join`, socket `/api/camera-links/socket` | **immersive: yes** |

Navigation [CR-1]: every screen opens without an account (guest mode, CR-1.7). On load the app asks
`POST /api/auth/refresh` (cookie); only a 401 means guest. Any other failure of that first refresh (offline, 5xx, 429)
shows a "Reconnecting" `Alert` (info) with "Try again" in a `NarrowShell` instead of the screens, retried on its own
after 2 s, doubling to 60 s (a 429's `Retry-After` up to 5 min when longer), and at once when the browser comes back
online; it never switches to guest mode, so a reload mid-workout still opens the server session and flushes its
queued sets once the refresh answers. A guest's data lives in this browser under one versioned
`localStorage` key (`pulsewise.guest.v1`, `web/src/data/guestStore.ts`) and no other API call is made except
`GET /api/config`. Guest Plan, History and Settings show an `EmptyState` "Sign in with email" with one primary action
(CR-1.8). After sign-in: guest data is moved by `POST /api/me/import` (batches of ≤ 5 sessions and ≈ 250 KB; the
first carries the profile, safety answers and settings), then only what was moved is removed from the guest key (it is
read again first, so another tab's writes stay and move next time; a guest workout still running in another tab keeps
its session). A refusal that retrying cannot fix (a 4xx other than 401/429, e.g. 422 `IMPORT_LIMIT_REACHED`) shows a
banner `Alert` above every screen except Workout, with "Try again" and "Discard them" (danger, confirm `Dialog`), and
the same data is not sent again on its own; 429, 5xx and offline are retried quietly on the next load. Then `/onboarding` until `onboardingComplete`, else `/`. Sign out calls `POST /api/auth/logout` and returns to
the landing page (CR-2.2). A 401 `UNAUTHENTICATED` from any call made with the token ends the session (D-22). Unknown routes →
not-found view (guests too).
Token: memory only (never `localStorage`/`sessionStorage`); renewed from the `pw_refresh` cookie at load, every 30 min
and when a tab comes back, single-flight across tabs (Web Locks; one retry without them).

## UI-1 Login / Login link / Register [CR-1.2, CR-1.3]
- Lead: the form. Primary: "Email me a code", then "Sign in". No passwords; one flow signs in or creates the account.
- Step 1: email (≤254, email format); invite code (1–64, optional, "Only needed for a new account") only when
  `registrationMode` is `invite`. Link "Continue without signing in" → `/start`. The brand links to `/`; the public
  page links sit under the card.
- Step 2 "Check your email": 6-digit code field (`one-time-code`), "Send a new code", "Use another email". A wrong code:
  "That code is not right. Check the email or ask for a new code." `REGISTRATION_CLOSED`: "New accounts are closed.
  You can still sign in with an existing account." Invite errors: the API's message.
- `/login/link#token=…`: the token is read once and removed from the address bar (`history.replaceState`) before it is
  verified; then the same redirect as the code. Used or expired link: `Alert` + "Sign in with email".
- `/register` redirects to `/login`.
- States: loading config (skeleton), submitting (button loading), field errors (zod + API), API error `Alert`
  (429: "Too many attempts. Try again in N minutes"), success redirect.

## UI-2 Onboarding
- Lead: current step with "Step n of 3" ("of 2" for a guest: safety notice and readiness only, then the workout
  picked on Today, CR-1.18). Primary: Continue.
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
- Guest [CR-1.18, CR-1.7]: "Pick an exercise" card: the five FR-5 exercises (radio group), defaults from the starter
  session (`shared/coach` `STARTER_SESSION`; others 2 × 8 or 2 × 20 s) editable: sets 1–5, reps 3–20 or hold 10–90 s.
  Start workout → the safety notice and readiness check once (Onboarding, 2 steps, kept in the browser) → the
  Workout for that one exercise. No plan, resume or profile step. A line links to "Sign in with email". When the
  browser removed older workouts to keep the latest 50, a muted line says how many (also on the guest History).

## UI-4 Plan
- Lead: current week. Week tabs (`ChipGroup`) 1–4; each session a `Card` with its blocks. Source badge (`template` → "Template", else "Coach model"). Opens on `progress.currentWeek`.
- Primary: Regenerate plan → confirm `Dialog` ("This replaces your current plan") → `POST /api/coach/plan`.
- Empty: link to Today. Loading skeleton, error alert. Guest: the "Sign in with email" `EmptyState` (CR-1.8).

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
- Data port pinned at mount: a guest workout stays in the browser store even if another tab signs in meanwhile; at
  Finish it is imported (`POST /api/me/import`) and the summary opens under its account id (History if that fails).
- Voice dialog: pain is never dropped. "It hurts" at the effort question saves the set at once with `pain: "pain"` and
  RPE 10 (the cautious value for an unanswered effort); "stop" or "finish" in the middle of the questions saves the
  counted reps with the answers given and RPE 10 / pain "none" for the unanswered ones.

- Phone cameras [CR-4]: side-panel section with "Add phone camera" / "Manage phone cameras" → `Dialog` with the QR code, "Copy
  link", steps, the connected phones and "Remove". States: making a code, error with "Show a new code", reconnecting, full (no
  code shown), localhost (phones cannot open it). Each online phone's skeleton sits in a small picture at the top left; the
  one that counts has the accent border. Calls: `POST /api/camera-links` and the socket, only after the button is pressed.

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
- Guest: the "Sign in with email" `EmptyState` instead of the list (CR-1.8). Imported guest sessions have no
  week/day (shown as "Single exercise").

## UI-9 Settings
- Lead: profile form. Primary: Save. Sections (cards): Profile; Voice (mute, volume, voice, speak rep numbers);
  Camera (mirror front camera); Voice input (toggle + "In some browsers speech recognition audio is processed by the
  browser vendor's servers."); Where the coach runs (FR-47 label); Developer (model variant lite/full, show overlay,
  thresholds read-only table from `/api/exercises`, last coach source, live FPS note); Danger zone (Delete account →
  dialog: "Email me a code" to the account's address, then the 6-digit code; `DELETE /api/me { code }`; a wrong code
  shows the API's message; success returns to the landing page). Voice commands toggle defaults to on (CR-1.14).
  Guest: only the "Sign in with email" `EmptyState` (CR-1.8).
- States: loading, saving, saved (`Alert` success / toast), validation and API errors.

## UI-10 Landing [CR-2.2]
- Who: visitors who are not signed in, at `/` (signed-in users get Today there). Tab title "Pulsewise".
- Lead: `PageShell` h1 "Pulsewise", one muted sentence on what it does. Actions: "Sign in" (secondary, `/login`) and
  the one primary "Start a workout" (`/start`). A browser holding guest workouts gets "Continue" (`/start`) instead,
  with a muted `role="status"` line "N workouts are saved in this browser…". No "Request an invite" (open
  registration, CR-1.19).
- Content: a card with the rep-counting screenshot (`web/src/assets/rep-counting.png`, hashed by Vite, served from
  the app; taken from the app's own e2e run with Chrome's test camera and the recorded squat landmarks; alt text and
  a caption that say so) beside a "How it works" card (4 numbered steps); a card with a lock `IconWell` and the h2
  "Video never leaves your browser; only numbers and the text of spoken answers reach the server" plus "What is stored" → `/privacy`; a muted line
  "Not medical advice. Stop if you feel pain." → `/disclaimer`.
- States: static, no loading, empty or error state (no data call). Two variants: new visitor / returning visitor.

## UI-11 About · Privacy · Disclaimer · Credits [CR-2.3]
- Public, static, no API call; each `PageShell` (h1 = page name) with a text column of `Card` sections (h2 each).
- About: what Pulsewise is; "a personal, non-commercial project made by Ankur Zilpelwar"; link https://zilpelwar.com;
  links to the other three.
- Privacy: no video/images (the privacy line as h2); what the browser keeps without an account; what the server
  stores with one (account, sign-in hashes, profile, safety answers, plans, workouts with reps/effort/pain answers and
  per-rep detail, abuse counters, request logs) as a `<dl>`; what reaches other services (mail provider, hosted coach
  model with numbers only, browser speech recognition vendor note); how to delete the account (Settings › Delete
  account, emailed code) and what that removes. Derived from migrations/*.sql and the code; keep in step.
- Disclaimer: the onboarding safety points from `web/src/content/safety.ts` (the same constant Onboarding step 1
  renders), plus what the app can and cannot do.
- Credits: MediaPipe Tasks Vision (version from the manifest) and the Pose Landmarker lite model, Apache 2.0 notice
  in a `pre`; Inter (SIL OFL 1.1); Line Awesome icons (MIT, via react-icons); libraries; link to
  `/licenses/third-party.txt` (generated at build by `web/scripts/third-party-licenses.mjs` from node_modules).

## UI-12 Phone camera (immersive) [CR-4]
- Opened by scanning the code on the Workout screen; rendered outside `AppShell`. Portrait and landscape phones.
- Primary: "Start camera" (the camera is asked for only then; back camera, never the microphone).
- Live: video with the skeleton; a panel below with the connection ("Connected as phone 1", "Connecting", "Waiting for your
  computer"), what this phone sees and how to place it better, what the workout is doing, "Switch camera" and "Stop camera".
- States: no code (what to scan) · starting · camera errors in phone words · could not join (full, old code, too many tries) ·
  stopped, with the reason (workout finished, removed, code no longer valid, opened in another tab, no contact with the
  computer for 5 minutes, hidden for a minute, camera lost, model failed) and "Start camera" again where that can work.
- Way back: there is no screen to go back to. "Stop camera" ends the phone's part and gives its place back.
- The phone keeps its place in `localStorage` (`camera-phone`) until the link ends, so a reload does not use the second place.
  The screen stays awake while filming where the browser allows it.
