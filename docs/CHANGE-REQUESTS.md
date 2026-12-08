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
