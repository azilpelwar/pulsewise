---
description: Functional abuse — valid requests that are harmful in bulk or in intent (cost, scraping, farming, quotas)
alwaysApply: false
---

# Functional abuse (apply each block whose capability or feature the product has)

`security.md` stops requests that break the rules. This file is about requests that follow the rules one at a time
and still hurt the product: running up its bill, copying its data, farming its free tier, or using a feature for
something it was not built for. A spec rarely states these limits, so the harness adds them by default.

**How it applies.** `/spec-to-plan` copies each block that applies into SPEC.md's Abuse cases (AB-n) when the spec
has none, puts its limits on the story cards (an "Abuse" criterion per card that touches the feature), and logs
every default it picked in docs/DECISIONS.md. `/security-audit` tests them from the code side, the attacker in
`/redteam` probes them from outside (area `abuse`). Every limit is an env var with the default below, read through
`src/config.ts`, so a human can tune it without code. Counters live in the database or another shared store, never
in process memory (`correctness.md`). A limit the spec rules out is not added: the spec wins, and the decision log
says so.

## LLM features (`CAP_LLM=yes`)
- **Scope guard.** Every endpoint that calls a model serves only the product's task. Off-topic use (general chat,
  homework, code generation, translation of arbitrary text, role-play) is refused before the model is called where
  possible (a cheap classifier, a structured input with fixed fields instead of free text, length limits), and in
  the system prompt otherwise. A free-text box that forwards anything to the model is a free chatbot on your bill.
- **System prompt and tool extraction.** Requests to reveal, repeat, translate or summarise the instructions, tools
  or other users' context get the normal refusal shape. Probe it in several phrasings and languages.
- **Input stuffing.** Max input characters per field and per request (spec value, else 4,000 characters); the
  server counts, not the client. Files or URLs that expand into prompt text count after expansion.
- **Output amplification.** Max output tokens per call; refuse requests that ask for "as long as possible", many
  variants, or repeated generation in one call; no client-controlled `max_tokens`, `n`, temperature or model name.
- **Per-user quota.** Calls per user per day (default 50) and per minute (default 5), plus a per-IP limit for any
  model call reachable without login (default 10 per day). 429 with the error shape and a retry hint.
- **Multi-account spreading.** Quotas also per IP and per device or payment fingerprint where the product has one;
  new accounts get a lower quota until verified (email or what the spec uses).
- **Global cost cap.** `LLM_DAILY_BUDGET_USD` switches every model endpoint to the spec's fallback when reached
  (`llm.md`), and logs it. Tests: quota reached, budget reached, off-topic refused, extraction refused.

## Accounts and free tiers (`CAP_AUTH` is not `none`)
- **Signup farming.** Per-IP signup limit (default 5 per hour) and the same email normalised (case, `+tag`, dots
  for providers that ignore them) counts as one account. Disposable-email blocking only when the spec asks.
- **Trial and credit resets.** Anything granted once per user (trial, credits, coupon) is keyed to something a new
  account cannot reset alone (verified email, payment fingerprint, device) and is checked in the same transaction
  that grants it.
- **Referral and invite loops.** Rewards only after the referred account does the qualifying action; self-referral
  (same email root, IP, payment fingerprint) earns nothing; a cap per referrer.

## Data scraping (any list, search or public detail endpoint)
- **Enumeration.** Public ids are unguessable (UUIDs, not sequential) unless the spec shows integers; then rate
  limit detail reads and make 404s for missing and forbidden look the same.
- **Bulk reads.** `limit` capped (`api-contract.md`), deep offsets capped or cursor-only, per-user and per-IP read
  limits on search and list endpoints (default 120 per minute).
- **Bulk export.** Export endpoints are authenticated, rate limited (default 5 per hour) and scoped to the caller's
  own data; large exports run as jobs with a size cap.

## Storage and media (`CAP_MEDIA` is not `none`, or any upload)
- **Quotas.** Per-user storage quota and file count (spec values, else 100 MB and 500 files); checked before the
  upload is accepted, not after.
- **Processing amplification.** Small input that costs a lot to process (long durations, huge dimensions, many
  pages, nested archives) is rejected by probe before any job runs (`media.md`); jobs per user are capped.
- **Free hosting.** Uploaded files are served only where the product needs it, with `Content-Disposition` and no
  hotlinking from other origins where the spec allows; public links expire.

## Jobs and queues (`CAP_JOBS=yes`)
- Jobs per user in flight (default 5) and per day; a duplicate request for the same work returns the existing job.
  One user cannot fill the queue for everyone.

## Messaging (any feature that sends email, SMS, push or invites to an address the user types)
- Per-user and per-recipient limits (default 10 per hour, 3 per recipient per day), no free-text in the subject or
  sender name, and an unsubscribe or block path where the spec has one. The product must not be a free spam relay.

## Realtime (`CAP_REALTIME=yes`)
- Connections per user (default 5) and per IP, message rate per connection, max message size, idle timeout, and
  subscriptions only to channels the user can read.

## Reporting
- Abuse findings with a limit the spec states are FAIL. Missing limits the spec does not state are RISK: fixed
  with the defaults above unless the human or the spec rules them out. Both go in docs/REDTEAM.md.
