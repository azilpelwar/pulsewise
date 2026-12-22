# Change requests

## CR-1 Voice-first workout, use without login, passwordless email login (2026-12-08, Ankur)

Requirement as given (chat, 2026-12-08, verbatim):

> When the start workout is kind of in progress, I would um, have the session, overall workout session, to be a
> conversational one, rather than I have to click some buttons and then go back to the laptop and see. It needs to be
> conversational one. So once I do the start workout and keep my laptop and the webcam in front, it will do most of
> those things using audio or commands which the user does. And if so, for example, such as maybe it would at the end
> of the repetitions, or so if I'm doing some repetitions and I just stop in between, then it would just say, okay,
> let's stop here, and since you did 10 repetitions this one, was it okay, do you want to go ahead for the another
> set, or should we stop here? So those conversations can be just done conversational one based on what user says.
> For now, we can just go and have English as a language. Later we can have multilingual to this one. And uh, this
> also needs to, so the follow-ups on the workout, so for example, how was the pain and all, you could just ask it via
> voice. And similarly, other things too, you could have it via voice. Now I also see that you have added
> authentication plans and history, those things. I don't know how this should be handled, but I believe I want to
> have a uh, simple to use, even non-login screen too. But if you want to store your history, or you want to restore
> some things, or you want to continue with the actual sessions from the older ones, or you want to create plan, then
> you might need to log in, and login can be very easy, it doesn't needs to be very quick. So it could be, I believe,
> could be a magic link kind of way, where we send an OTP to the email, or we can send an um, OTP to the email, or
> send a link to the email, and they can just open and log into the site. No fancy stuff, and maybe don't need the
> password to here. um, Also, if the user doesn't want to sign up, then we can store everything in the browser, and
> then if we have data, if once the user logs in, and if the browser data exists, we can sync it to that user profile.

> let's not add password option - let's keep it hassel free. also have long expiry of the session on the browser

> no offline - have the online way only

Confirmed in chat on 2026-12-08: the proposal "voice-first workout in English; use without login with data in the
browser; passwordless email code or link; browser data synced to the account on first login; no passwords at all;
long browser sessions; online only".

### Items

**Passwordless login and long sessions**
- **CR-1.1** `POST /api/auth/email/start { email, inviteCode? }` sends one email holding a 6-digit code and a sign-in
  link. Always 202 with the same body whether or not the email has an account (no account enumeration). Code and
  link expire after 10 minutes, are single use, stored only as hashes; a new start invalidates the previous code.
  Rate limits: 5 starts per email per hour, 20 per IP per hour (429 `RATE_LIMITED`).
- **CR-1.2** `POST /api/auth/email/verify { email, code }` or `{ token }` (from the link) signs the user in, creating
  the account on first verify. Wrong code → 401 `CODE_INVALID`; 5 wrong codes burn the code. Registration mode
  (FR-43) still applies when an account would be created: `invite` needs a valid invite code (given at start),
  `closed` refuses new accounts (403 `REGISTRATION_CLOSED`).
- **CR-1.3** No passwords anywhere: `POST /auth/register` and `POST /auth/login` are removed (404); existing users
  sign in with their email. `password_hash` becomes nullable and is no longer read or written.
- **CR-1.4** Long sessions: verify sets a refresh token in an `HttpOnly; Secure (off localhost); SameSite=Strict;
  Path=/api/auth` cookie. It lives 90 days, sliding: every refresh rotates it and restarts the 90 days. Access tokens
  stay JWTs of at most 1 h, kept in memory. `POST /api/auth/refresh` (cookie) returns a new access token;
  `POST /api/auth/logout` revokes the refresh token. Refresh tokens are stored hashed and revocable; a reused
  (already rotated) token revokes that login's whole token family.
- **CR-1.5** Deleting the account (`DELETE /api/me`) no longer takes a password: it takes a fresh email code
  (`POST /api/auth/email/start` then `DELETE /api/me { code }`), and revokes all refresh tokens.
- **CR-1.6** Email sending goes through one adapter: `MAIL_TRANSPORT=console` (development only: prints the sign-in
  link and code to the app log at info level, refused in production), `smtp` (Mailpit in the dev compose file, any SMTP
  server), or `resend` (HTTPS API, key in `MAIL_RESEND_API_KEY`). The production transport is the human's account.

**Use without login, sync on login**
- **CR-1.7** Without signing in, a visitor can accept the safety notice, set a profile, and do a workout from a
  built-in starter session (no plan). Profile, safety acceptance, sessions and set logs are kept in the browser
  (`localStorage`), never sent to the server. The next-set recommendation for a guest comes from the same `rules`
  logic and FR-31 guardrails as the server, run in the browser; guests never call the coach API.
- **CR-1.8** Plans, history across devices, resuming earlier sessions and the model-backed coach need sign-in; those
  screens offer "Sign in with email" to a guest.
- **CR-1.9** On the first sign-in from a browser that holds guest data, the app uploads it once:
  `POST /api/me/import { profile?, safety?, sessions: [...] }` (each session and set with a client id, idempotent),
  then clears the guest data. Server data wins over guest profile fields that are already set.

**Voice-first workout (English)**
- **CR-1.10** One tap on "Start workout" asks for camera and microphone together and then needs no more touches: the
  setup checklist is spoken, and the set starts by itself with a spoken 3-2-1 once the checklist passes and the user
  holds the start position for 1 s.
- **CR-1.11** A set ends by itself when the target reps or hold time is reached, when the user says "stop" or "done",
  or when the user stops moving for 3 s after at least one rep (EC: pause before the first rep does not end it).
- **CR-1.12** After each set the app speaks and listens: "You did N reps. How hard was that, from 1 to 10?" → RPE;
  "Any pain?" → none / mild discomfort / pain; then speaks the recommendation (or the pain stop message, FR-31); then
  "Another set, or stop here?" → next set, next exercise, or finish. Every prompt is also shown as text with the
  same choices as buttons.
- **CR-1.13** English answers are understood by a fixed grammar, not a model: numbers 1–10 as digits or words,
  plain-language effort words ("easy" 3, "moderate" 5, "hard" 7, "very hard" 9, "max" 10), yes/no synonyms, pain
  phrases ("no", "a bit sore" → mild discomfort, "it hurts", "pain" → pain), and "repeat", "stop", "skip", "finish".
  An answer not understood gets one re-prompt; after 8 s of silence twice, the dialog waits on screen for a tap.
- **CR-1.14** Voice input is on by default for the workout (it was off, FR-26) and can be turned off; the
  vendor-processing note (FR-26) is shown before the first start. The microphone is requested with the camera on
  "Start workout" (changes MED-2's "on that toggle").
- **CR-1.15** After the last set, the summary bullets are read aloud.
- **CR-1.16** All spoken and shown strings for the dialog live in one English message table, ready for later
  languages.
- **CR-1.17** Online only: no service worker or offline reload (NFR-6's "after first load works offline" is dropped;
  a set made while the network drops is still kept and retried, EC-8).

Product intent added (chat, 2026-12-08, verbatim):

> The intention of this app is to have an easy uh, easy to do exercises and just on a laptop when I uh, and as a
> simple coach for the exercise I choose. If you need some extra details, for example planning and other things, you
> can definitely log in and store your whole chart and all, but it needs to be very simple and easy to use and open
> to everyone.

- **CR-1.18** The home screen's main action is "pick an exercise and start": the user chooses one of the exercises
  (with default sets and reps or hold time, editable) and goes straight to the voice-first workout. No plan,
  profile or login is needed for this path; the only gate is the one-screen safety notice (FR-2), kept in the browser
  for guests. The guest starter session of CR-1.7 becomes this chosen-exercise session.
- **CR-1.19** Open to everyone: `REGISTRATION_MODE` defaults to `open` in every profile, including cloud (changes
  FR-43's cloud default `invite`). `invite` and `closed` stay available. Abuse is bounded by the existing per-IP
  sign-in limits (CR-1.1), per-user coach limits (FR-36) and the global coach budget (FR-44).

## CR-2 Pulsewise name, public landing page, About / Privacy / Disclaimer / Credits (2026-12-08, Ankur)

Requirement as given (chat, 2026-12-08, verbatim):

> Handle this as a change request.
> 1. Name: the product is Pulsewise. Use it in the UI, page titles, meta tags, README and docs. Replace any "Health" or "FormCoach".
> 2. Public landing page for signed-out visitors, replacing the login wall at /: what it does, screenshots or a short clip of rep counting, "Video never leaves your browser; only numbers reach the server", and Sign in / Request an invite buttons.
> 3. Add About, Privacy and Disclaimer pages reachable without signing in:
>    - About: what it is, a personal non-commercial project, made by Ankur Zilpelwar (link zilpelwar.com).
>    - Privacy: exactly what data is stored (account, profile, reps, effort, pain answers), that no video or images are sent, and how to delete an account.
>    - Disclaimer: the onboarding safety text (not medical advice, check with a professional, stop on pain).
>    - Credits: MediaPipe pose model with its Apache 2.0 licence notice.
> 4. Re-run the spec audit against the current code. List every partial or missing item by ID and propose which must close before this is tagged Live. Stop for my review.
> 5. Optional, after 1 to 4: a no-account demo for one exercise (camera, pose tracking, rep counting, nothing saved).
>
> Check which of these change requests are valid to do. If those are stale or older ones, you can ignore those. But otherwise, um, include or implement the ones which you feel are right to implement.

The last paragraph lets stale parts be dropped ("If those are stale or older ones, you can ignore those"). Readings:
docs/DECISIONS.md D-48.

### Items

- **CR-2.1** The product name is **Pulsewise** everywhere a person sees it: the `APP_NAME` default (API config,
  `GET /api/config`, `.env.example`, compose files), the app shell brand, Login and Login link, every page's
  `<title>` (`<Page> · Pulsewise`), the meta description and Open Graph tags in `web/index.html`, the sign-in email
  ("Your Pulsewise sign-in code"), README and docs. "Health" and "FormCoach" stop being product names. The domain
  `health.zilpelwar.com` stays (a hostname, not the name); quotes in this file stay verbatim.
- **CR-2.2** Signed-out visitors at `/` see a public landing page: what the app does, one image of rep counting made
  from the app itself, the line "Video never leaves your browser; only numbers reach the server", the primary
  action "Start a workout" (the guest flow, now at `/start`) and "Sign in". A visitor who already has workouts in
  this browser gets "Continue" instead. Signed-in users at `/` still get Today. *Adjusted:* the login wall it
  replaces no longer exists (CR-1.7), and "Request an invite" is **dropped** because registration is open to
  everyone (CR-1.19).
- **CR-2.3** About, Privacy, Disclaimer and Credits open without signing in (`/about`, `/privacy`, `/disclaimer`,
  `/credits`) and are linked from the landing page and the footer of every app page. About: what it is, a personal
  non-commercial project made by Ankur Zilpelwar, link to zilpelwar.com. Privacy: exactly what is stored (from the
  schema and code), that no video or images are sent, how to delete the account. Disclaimer: the onboarding safety
  text, from the same source as onboarding. Credits: MediaPipe Pose Landmarker with its Apache License 2.0 notice,
  plus the other bundled assets that need attribution (Inter, Line Awesome via react-icons), and a licence text file.
- **CR-2.4** *Not built here:* re-running the spec audit and proposing what must close before Live is the human's
  own review step (kept with Ankur).
- **CR-2.5** *Deferred (stale):* a no-account demo for one exercise is already delivered by guest mode (CR-1.7,
  CR-1.18: camera, pose tracking, rep counting with no account; the browser keeps the workout so it can move to an
  account later). Not built.

## CR-3 Understand free spoken answers with the coach model (2026-12-09, Ankur)

Requirement as given (chat, 2026-12-09, verbatim; the proposal it answers is summarised below the quotes):

> Yes let’s go with your recommendation. Can we use any in browser modal or free modal for this? Or we need a llm for this? What is recommended?

> The app will be open it might be prone to abuse how to handle it?

> Makes sense. Keep the feature as modal agonestic so that in future the modal can be replaced easily if the chosen modal is not performing right

The recommendation accepted: today the post-set voice answers (effort, pain, next step) are matched against fixed
English phrases (CR-1.13). Add a language model that turns free speech ("my left knee felt a bit off on the last
few") into structured effort, pain (and where) and next step. The code pain rules still decide (any pain stops the
exercise, FR-31); phrase matching stays the fallback when the model is off, slow or unsure; a small hosted model is
called server-side with the transcript text only (never audio or video); guests stay on the phrase rules. Readings
and the in-browser assessment: docs/DECISIONS.md D-50.

This CR replaces, for the transcript only, the AB-2 / §8 statement "no user free text reaches any prompt".

### Items

- **CR-3.1** `POST /api/coach/understand` (signed-in only, 401 otherwise): body `{ question: rpe|pain|painDetail|next,
  transcript: 1–200 chars after control and invisible characters are removed, exerciseId? }` → 200 `{ effort: 1–10 |
  null, pain: none|mild_discomfort|pain|null, painLocation: one of 21 body parts | null, side: left|right|both|null,
  next: nextSet|nextExercise|finish|null, command: repeat|stop|skip|null, confidence: 0–1, source }`. 400 on invalid
  input.
- **CR-3.2** Model-agnostic: the call goes through the provider chain over any OpenAI-compatible provider; its own
  order `COACH_UNDERSTAND_PROVIDERS` (default `COACH_PROVIDERS`), so understanding can run on a different model than
  the coach and be swapped by config. `rules` is always last and understands nothing.
- **CR-3.3** Model output is untrusted: a strict schema (enums, one integer, a confidence, no free text, no extra
  key); invalid output is retried once, then the answer is "nothing understood" (`source: rules`). Timeout
  `COACH_UNDERSTAND_TIMEOUT_MS` (default 2000) per attempt.
- **CR-3.4** Prompt injection: the transcript is passed as a JSON string inside `<transcript>` tags with `<`, `>`
  and `&` escaped, and the system prompt says it is untrusted data. Nothing the model says is shown or spoken.
- **CR-3.5** Abuse: own per-user limits (`COACH_UNDERSTAND_USER_HOURLY_LIMIT` 120, `_DAILY_LIMIT` 400) and per-IP
  limit (`COACH_UNDERSTAND_IP_MINUTE_LIMIT` 30), in Postgres, 429 with `Retry-After`; never counted toward the FR-36
  coach limit. Provider daily request and token caps (FR-44) and slots (FR-45) are shared with the coach. Kill switch
  `COACH_UNDERSTAND_ENABLED=no`: every answer is "nothing understood" with no call and no count.
- **CR-3.6** `GET /api/coach/status` adds `understandsSpeech` and `sendsTranscriptToProvider`.
- **CR-3.7** Browser: the phrase rules read every answer first. The model is asked only when they did not understand,
  or the answer is longer than three words, and never for a pain word they caught or a command. The conversation
  waits at most 2.5 s, does not count silence while waiting, and drops a late reading after a tap or a newer answer.
- **CR-3.8** Safety: the more cautious pain reading wins (the model can raise none → mild → pain, never lower one);
  a model pain reading counts from confidence 0.3, every other field from 0.6; any pain still stops the exercise in
  code (FR-31). The rules' effort, next step and commands win when they understood.
- **CR-3.9** Where it hurts: when the model names a body part, the pain stop caption says "Noted: left knee." and the
  conversation result carries it. Not stored yet (follow-up).
- **CR-3.10** Disclosure: Onboarding, Settings and Privacy say the text of spoken answers (never audio or video) goes to
  the hosted model when it applies; the landing privacy line becomes "Video never leaves your browser; only numbers and
  the text of spoken answers reach the server".
- **CR-3.11** Logs: one line per call with user id, question, transcript length, source and latency; never the
  transcript.
- **CR-3.12** Evals: a candidate set of utterances for human review; the model choice is `needs-human-data` until it
  passes on Ankur's ground truth.

## CR-4 Phones as extra camera angles (2026-12-22, Ankur)

Requirement as given (chat, 2026-12-22, verbatim):

> Can we use a phone camera as a secondary camera for 2 nd angle for person so that it becomes easy to track and tell what's wrong and right. May be we can have an add secondary camera using a QR code to join the session and have another view for the person one. Even 2 phones could be used - any max 2 devices can join the session for 2 nd view of the person for better angle and hepp

Read as: the computer's camera stays the main one and up to two phones join it. Works for guests too (CR-1.7). Design and
readings: docs/DECISIONS.md D-51.

### Items

- **CR-4.1** Workout has "Add phone camera": a QR code (and a link to copy) that opens `/camera` on a phone. No account and
  no app to install. The code works for one workout, at most 3 hours, and stops when the workout ends.
- **CR-4.2** At most two phones per workout. A third gets a clear refusal. The user can remove a phone; its camera turns off
  and its place is free again. A dropped connection or a reload takes the same place back.
- **CR-4.3** Privacy: the pose model runs on the phone. Only body-point numbers go through the server, to that one workout
  screen; no video, no image, nothing stored or logged. Tokens are random, stored as hashes, and never in a URL a server sees.
- **CR-4.4** Tracking: the camera with the best side view leads (setup check, calibration, rep count, side-view rules). When
  it loses the person or goes silent during a set, another camera with a clear side view takes over and the count goes on.
- **CR-4.5** Front view: a camera facing the user checks what a side view cannot: knees caving in (squat) and leaning to one
  side (squat, lunge). These are cued, drawn, logged and summarised like the other form rules.
- **CR-4.6** The Workout screen shows each phone's skeleton in a small picture and says what each phone sees and does; the
  phone says whether it is connected, which side it sees and how to stand it better.
- **CR-4.7** Abuse and safety limits: links and joins per IP, sockets per IP and in total, message size and rate, a hello
  deadline; a phone turns its camera off when the workout ends, when it is removed, or when the computer is gone 5 minutes.
