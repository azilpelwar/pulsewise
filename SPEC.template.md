# <Product name> — Product Specification

Version <n> · <date> · Owner: <name>

How to use this template: copy it to `SPEC.md` (or run `/spec-draft "<your idea>"`, which fills it in and asks only
what it cannot infer). Keep every section heading. A section that does not apply says `Not applicable.` Every
testable line carries an id from §0, so the harness can trace it to a story, a test and the release audit.

## 0. Requirement ids

`FR-n` functional · `DM-n` data · `API-n` endpoints · `UI-n` screens · `LLM-n` model behaviour · `MED-n` media ·
`JOB-n` background work · `INT-n` integrations · `NFR-n` non-functional · `EC-n` edge cases · `AB-n` abuse cases · `AC-n` acceptance.
(Use your own prefixes if you prefer; list them here. `/spec-to-plan` copies this list into `SPEC_ID_PATTERN`.)

## 1. Capabilities

What this product needs. `/spec-to-plan` copies it into `harness.env` (`CAP_*`), which switches harness steps,
rules and checks on or off. Answer every line.

| Capability | Answer | Notes |
|---|---|---|
| UI | yes / no | web screens people use in a browser (§7) |
| API | yes / no | an HTTP API, for the UI or for other clients (§6). `no` = frontend-only app |
| Database | postgres / none | `none` = no persistent data, or data only in files the app ships with |
| Auth | none / password / oauth / magic-link | who signs in, and how (§3) |
| LLM | yes / no | the product itself calls a language model (§8) |
| Media | none / image / audio / video / camera / microphone (any combination) | files (upload, processing, playback, generation) and live capture in the browser (§9) |
| ML | none / browser / server | the product runs its own non-LLM model (pose, detection, classification) (§8b) |
| Background jobs | yes / no | scheduled or queued work outside a request (§10) |
| Realtime | yes / no | live updates pushed to clients (websocket, SSE) |
| Integrations | none / list | outside services: payments, email, maps, storage, data feeds (§11) |

## 2. Summary

One paragraph: what it is, who it is for, the problem it solves. Then 3–5 goals, each measurable.

## 3. Users, roles and flows

- Roles and what each may do (a permission table if more than one role).
- The main flows, step by step (Flow A, Flow B ...). Each flow ends with what the user sees.

## 4. Scope

- **In this build:** the features, by id range.
- **Out of scope:** what will not be built, so nobody builds it by guess.

## 5. Functional requirements

One line per rule, each testable: `**FR-n** <actor> can <action> <object> <constraint>; <what happens on success>;
<what happens on failure, with the status or message>.` Group by feature.

## 6. API (if API = yes)

| Id | Method + path | Auth | Request (fields, types, limits) | Success (status + example) | Errors (status + code) |
|---|---|---|---|---|---|

Error shape, pagination style, id format, money and time formats, if they differ from the harness defaults.

## 7. Screens (if UI = yes)

| Id | Screen | Route | Who | Lead (what it opens with) | Primary action | Immersive? |
|---|---|---|---|---|---|---|

Immersive = fills the viewport (camera, canvas, map, video) instead of the standard page layout; it still has a
visible way back.

Per screen: what the user can do; loading / empty / error / success states; form fields with limits. Viewports
it must support. Themes: light and dark following the system setting (light when there is none), with a toggle,
unless you say otherwise here. A prototype or mock, if any (path), and whether pixel baselines are wanted.

## 8. LLM behaviour (if LLM = yes)

- **LLM-n** per use: what the model does (summarise, classify, extract, chat, generate), its input, the exact
  output shape (JSON schema or text rules), and what counts as a good answer (3–10 example inputs with expected
  outputs or grading rules: this becomes the eval set).
- Model tier or family if it matters; latency target; cost cap per request and per day.
- Fallback when the model fails, times out or returns invalid output (retry, default answer, error shown).
- Safety: user content that reaches the prompt (prompt injection), content the model must refuse, PII rules,
  what is logged.

## 8b. On-device or server ML (if ML ≠ none)

- **ML-n** per model: task, input (camera frames, audio, images, rows), output, where it runs (browser via WASM or
  WebGPU, or server), model file and size, and the latency or frame-rate target.
- **Accuracy:** the metric and threshold (`NFR-n`: "≥ 90% of reps counted correctly on the labelled set"), and the
  labelled examples you will provide (how many, which format, where). Until they exist, those requirements are
  reported as `needs-human-data`, never faked.

## 9. Media (if Media ≠ none)

- **MED-n** per use: upload, processing (resize, transcode, transcribe, thumbnail), playback, or generation.
- Accepted formats, max size, max duration or dimensions; what happens above a limit.
- Where files live (local volume, object storage), retention, who can access each file.
- Processing time target, and whether it may run in the background.
- **Live capture** (camera / microphone): what is captured and why, when the user starts and stops it, what happens
  on each failure (denied, no device, device busy, insecure page), whether anything is recorded or uploaded (or
  everything stays on the device), and what can only be checked by hand on real hardware (frame rate, latency).

## 10. Background jobs (if Background jobs = yes)

- **JOB-n**: trigger (schedule, queue, event), what it does, how often, retries and backoff, what happens on failure,
  and how a user sees the result.

## 11. Integrations (if any)

- **INT-n** per service: what it is used for, the real endpoint or dataset (URL), credentials needed (env var
  names, never values), rate limits, and the behaviour when it is down.

## 12. Data model

- **DM-n** per entity: fields, types, required, unique, limits, relations, delete behaviour. Seed or reference data
  and where it comes from.

## 13. Non-functional requirements

- **NFR-n**: performance (latency, throughput, page load), security, accessibility (WCAG level), privacy,
  browser and device support, availability.

## 14. Edge cases

- **EC-n**: empty, zero, max, duplicate, concurrent, expired, malformed, unauthorised, offline, slow network.

## 14b. Abuse cases

- **AB-n**: valid use that would hurt the product in bulk or in intent, and the limit that stops it: who could
  abuse what (the AI feature used as a free general chatbot, scraping every record, farming free trials, filling
  storage, spamming invites), the limit (per user, per IP, per day, a cost cap) and what the user sees when it hits
  (429 with a message, a fallback). Write "Use the harness defaults" to take the defaults in
  `harness/rules/abuse.md`; `/spec-to-plan` then writes them here and logs them.

## 15. Acceptance criteria

- **AC-n**: how a reviewer decides the build is done, each one checkable (a command, a click path, a test).

## 16. Runtime profile and deployment

API port, web port, health route and its exact body, boot deadline after `docker compose up`, required env vars.
Deployment, if any: where (host), who deploys (always a person: the agent prepares config and docs only), the
public URL (HTTPS), and the env vars per environment. Write "Local only" if there is no deployment.

## 17. Open questions

Anything undecided. `/spec-to-plan` lists these first and logs each answer in `docs/DECISIONS.md`.
