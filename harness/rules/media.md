---
description: Products that capture (camera, microphone), upload, process, store, play or generate media (CAP_MEDIA≠none)
alwaysApply: false
---

# Media features (only when `CAP_MEDIA` in `harness.env` is not `none`)

The Intake, Processing and Storage sections apply to uploaded or generated files; Device capture and Real-time
apply when the browser captures from a camera or microphone.

## Intake
- Limits from SPEC.md §9 enforced while streaming, before the file is fully read: max bytes, then max dimensions /
  duration / frame count after probing. Over a limit → 413 or 422 with the spec's message.
- Type by magic bytes and a real probe (`sharp` metadata for images, `ffprobe` for audio/video), never by extension
  or client `Content-Type`. Reject decompression bombs (huge pixel counts, absurd frame rates) and polyglots.
- Server-generated storage keys; the original file name is metadata only.

## Processing
- Anything slower than the request budget (transcode, transcribe, thumbnails of video) runs as a background job with
  a status the client can poll or receive (`queued | processing | ready | failed`), never in the request path.
- Tools run with timeouts and resource limits; their arguments are built from validated values, never from input
  strings. A failed job is retried with a bound, then marked `failed` with a reason.

## Storage and delivery
- One storage interface (`put/get/delete/signedUrl`), a local-volume adapter for dev and tests, and the real one
  (object storage) switched by env. Access is checked per file (ownership), signed URLs expire.
- Serve with the detected `Content-Type`, `X-Content-Type-Options: nosniff`, and HTTP range support for audio/video.
- Retention and deletion as the spec says; deleting the record deletes the stored file.

## Tests
- Tiny committed fixtures (`test/fixtures/media/`: a few KB each), plus generated ones for limits (an oversized
  header, a fake extension, a zero-length file). Never commit large media.
- Job tests use the local storage adapter and run the worker in-process. E2E covers upload → processing → ready.
- `/load-test` exercises uploads at the spec's size limit, and processing throughput if the spec sets one.

## Device capture (only when `CAP_MEDIA` includes `camera` or `microphone`)
- **Ask on a user action**, never on page load: a button ("Start camera") calls `getUserMedia`; explain why before
  the browser prompt. Request only what the spec needs (resolution, frame rate, `audio: false` when unused).
- **One message per failure**, each with a next step: `NotAllowedError` (denied: how to re-enable in the browser),
  `NotFoundError` (no device), `NotReadableError` (in use by another app), `OverconstrainedError` (retry with looser
  constraints), `SecurityError` / no `navigator.mediaDevices` (not a secure context: HTTPS or localhost only).
  Check `window.isSecureContext` first.
- **Always release**: stop every track (`stream.getTracks().forEach(t => t.stop())`) when the screen unmounts, the
  user stops, the tab is hidden (`visibilitychange`), or an error occurs. A test asserts tracks end on unmount.
- `Permissions-Policy` allows only what is used (`camera=(self)`, `microphone=(self)`); see the CSP presets in
  `harness/rules/security.md`.

## Real-time and per-frame code (capture, canvas, audio, animation)
- The per-frame logic (pose maths, audio levels, detection, smoothing) lives in a **framework-free core module**
  (`src/core/` or `web/src/core/`): plain functions or a class taking frames or samples in, results out. The UI
  only wires input → core → output.
- No framework state update per frame: keep frame data in refs or the core, render to canvas directly, and push to
  React state only on meaningful changes, throttled (a few per second).
- One `requestAnimationFrame` (or `requestVideoFrameCallback`) loop per view, cancelled on unmount; skip frames
  when processing is slower than input instead of queuing them; heavy work in a Web Worker.
- Core unit tests use **synthetic sequences** (generated frames or samples with known answers: still, moving,
  noise, dropouts) and assert results and timing budgets.

## Testing capture end to end
- Playwright launches Chromium with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`, plus
  `--use-file-for-fake-video-capture=<fixture>.y4m` / `--use-file-for-fake-audio-capture=<fixture>.wav` for a
  recorded input (`test/fixtures/media/`, a few seconds, small). Grant permissions in the context
  (`permissions: ['camera', 'microphone']`) and test the denied path with a context that has none.
- E2E covers: permission granted → feature works on the recorded input; denied → its message; no device → its
  message; leaving the screen → tracks stopped.
- What headless runs cannot measure (real frame rate, latency, GPU behaviour) is a `manual-pending` audit row with a
  written procedure (`.claude/commands/spec-audit.md`), never silently `delivered`.
