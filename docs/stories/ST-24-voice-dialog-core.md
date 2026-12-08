# ST-24 · voice-dialog-core · slice
Status: done
Spec ids: CR-1.12, CR-1.13, CR-1.16; affects FR-26, FR-29, FR-31
Goal: As a user I can answer the coach's after-set questions by voice in plain English, with the same choices on screen.
Depends on: ST-17
Risk: 🟡 interpretation of spoken answers; a wrong pain reading is a safety issue
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-24.1 | Given RPE answers "7", "seven", "about a six", "easy", "moderate", "hard", "very hard", "max", then 7, 7, 6, 3, 5, 7, 9, 10; "eleven", "zero", "six or seven" are not understood | docs/CHANGE-REQUESTS.md:79 | web/src/voice/grammar.test.ts › understands numbers, effort words and pain phrases |
| ST-24.2 | Given pain answers "no", "none", "no pain", "all good" → none; "a bit sore", "a little", "mild" → mild_discomfort; "it hurts", "pain", "sharp pain" → pain; "yes" → a clarifying question "Mild discomfort or pain?" | docs/CHANGE-REQUESTS.md:81 | web/src/voice/grammar.test.ts › reads pain answers with no pain before pain |
| ST-24.3 | Given yes/no synonyms and the commands "repeat", "stop", "skip", "finish", "done", then each maps to its intent in every state where it is allowed | docs/CHANGE-REQUESTS.md:81 | web/src/voice/grammar.test.ts › maps yes, no and the command words |
| ST-24.4 | Given a finished set of N reps, then the dialog says "You did N reps. How hard was that, from 1 to 10?", then "Any pain?", then the recommendation message, then "Another set, or stop here?", and emits result { rpe, pain, next } | docs/CHANGE-REQUESTS.md:75 | web/src/voice/dialog.test.ts › runs RPE, pain, recommendation and next step in order |
| ST-24.5 | Given pain, then the dialog speaks the FR-31 stop message and offers only "next exercise" or "finish" | docs/CHANGE-REQUESTS.md:76 | web/src/voice/dialog.test.ts › gives the pain stop message and no further set |
| ST-24.6 | Given an answer not understood, then one re-prompt; given 8 s of silence twice (or a second miss), then the dialog stops prompting and waits for a tap, still accepting a late voice answer | docs/CHANGE-REQUESTS.md:82 | web/src/voice/dialog.test.ts › re-prompts once and then waits for a tap |
| ST-24.7 | Given "repeat" at any question, then the last prompt is said again without counting as a miss | docs/CHANGE-REQUESTS.md:81 | web/src/voice/dialog.test.ts › repeats the last prompt |
| ST-24.8 | Given a tap on a choice at any point, then it answers the question exactly like the spoken answer | docs/CHANGE-REQUESTS.md:77 | web/src/voice/dialog.test.ts › accepts a tap as the answer |
| ST-24.9 | Given every say and show event, then its text comes from messages.en.ts by key, and each key has a caption and the button labels for its choices | docs/CHANGE-REQUESTS.md:87 | web/src/voice/messages.test.ts › takes every dialog string from the English table |
| ST-24.10 | Given web/src/voice/**, then no file imports react, react-dom or touches window, document or the speech APIs | docs/CHANGE-REQUESTS.md:87 | web/src/voice/dialog.test.ts › stays framework-free |

## Interfaces
- Exports (web/src/voice/index.ts): `parseAnswer(kind, transcript)`, `createSetDialog(opts)` → { start(setResult), hear(transcript), tap(choice), tick(ms), events }, `messages` (English table, keyed), types `DialogEvent` (say, show, listen, result, waitForTap)
- Endpoints / errors / model calls: none (the caller supplies the recommendation)

## Data
- none

## Files
- Writes: web/src/voice/{grammar,dialog,messages.en,index}.ts, web/src/voice/{grammar,dialog,messages}.test.ts
- Shared lines: none
- @covers: Workout

## Out of scope
- Speech APIs, microphone and Workout wiring (ST-26). Other languages (later; the table is ready for them).

## Done when
- Every criterion's test exists and passes; audit rows CR-1.12, 1.13, 1.16 updated honestly (partial until ST-26 wires them).
