import { Alert, Toggle } from '@/components/ui';

/** localStorage key: the vendor-processing note was shown at a start (CR-1.14). */
export const VOICE_NOTE_KEY = 'pulsewise.voiceNoteSeen.v1';

export const VENDOR_NOTE =
  "In some browsers speech recognition audio is processed by the browser vendor's servers.";

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked: the note is shown every time
  }
}

/** True once the user started a workout with the vendor note on screen. */
export function voiceNoteAcknowledged(): boolean {
  return storage()?.getItem(VOICE_NOTE_KEY) === '1';
}

export function acknowledgeVoiceNote(): void {
  try {
    storage()?.setItem(VOICE_NOTE_KEY, '1');
  } catch {
    // storage full or blocked: the note shows again next time, which is harmless
  }
}

/**
 * The note shown next to "Start workout" until the first start (CR-1.14, FR-26): what voice input does and where the
 * audio may go. Starting with it on screen acknowledges it.
 */
export function VoiceNote() {
  return (
    <div role="note" aria-label="Voice input" className="rounded-ds border border-ds-border bg-ds-canvas p-3">
      <p className="text-[13px] font-medium text-ds-text">Voice input is on</p>
      <p className="mt-1 text-[13px] text-ds-muted">
        Start workout asks for the camera and the microphone. The coach speaks and listens, so you can answer
        out loud. {VENDOR_NOTE} Nothing is recorded or uploaded by this app. You can turn voice input off in
        the panel or in Settings.
      </p>
    </div>
  );
}

interface Props {
  enabled: boolean;
  onEnabledChange: (on: boolean) => void;
  /** The browser has speech recognition. */
  supported: boolean;
  /** Why the app cannot listen right now (microphone blocked, vendor service unreachable). */
  message?: string | null;
}

/**
 * FR-26 / CR-1.14: voice input, on by default. The switch only chooses: the microphone is asked for with the camera on
 * "Start workout", and the Workout screen owns the one recogniser (paused while the coach speaks). Nothing is recorded
 * or uploaded by the app.
 */
export function VoiceInput({ enabled, onEnabledChange, supported, message }: Props) {
  return (
    <section aria-label="Voice input" className="space-y-2">
      <Toggle label="Voice input" checked={enabled} onChange={onEnabledChange} />
      {enabled && !supported && (
        <p className="text-sm text-ds-muted">
          This browser cannot listen. The coach still speaks and shows each question: answer with the buttons.
        </p>
      )}
      <p className="text-[13px] text-ds-muted">{VENDOR_NOTE}</p>
      {enabled && message && <Alert tone="info">{message}</Alert>}
    </section>
  );
}
