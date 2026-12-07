import { useEffect, useRef, useState } from 'react';
import { Alert, Toggle } from '@/components/ui';
import {
  browserRecognition,
  startRecognition,
  type RecognitionCtor,
  type VoiceCommand,
} from '@/vision/voice';

interface Props {
  enabled: boolean;
  onEnabledChange: (on: boolean) => void;
  onCommand: (command: VoiceCommand) => void;
  /** Stop listening without switching off (the camera is off). */
  suspended?: boolean;
  /** For tests: the recognition constructor. `null` = the browser has none. Default: the browser's. */
  ctor?: RecognitionCtor | null;
}

const BLOCKED =
  'The microphone is blocked. Allow it for this site in the browser, then switch voice input on again.';

/**
 * FR-26, MED-2: optional voice commands, off by default. The browser asks for the microphone when the switch goes
 * on (that is when listening starts) and listening stops when it goes off, when the camera is off and on leaving.
 * Nothing is recorded or uploaded by the app.
 */
export function VoiceInput({ enabled, onEnabledChange, onCommand, suspended = false, ctor }: Props) {
  const Ctor = ctor === undefined ? browserRecognition() : ctor;
  const [error, setError] = useState<string | null>(null);
  const onCommandRef = useRef(onCommand);
  const onEnabledRef = useRef(onEnabledChange);
  useEffect(() => {
    onCommandRef.current = onCommand;
    onEnabledRef.current = onEnabledChange;
  });

  // Listening (which triggers the microphone prompt) starts only from a click on the switch in this visit: a saved
  // "on" from an earlier visit shows the switch off until it is used.
  const [armed, setArmed] = useState(false);
  const listening = enabled && armed;

  useEffect(() => {
    if (!listening || suspended || !Ctor) return;
    const handle = startRecognition({
      ctor: Ctor,
      onCommand: (c) => onCommandRef.current(c),
      onError: (kind) => {
        setError(
          kind === 'denied'
            ? BLOCKED
            : kind === 'network'
              ? 'Voice input needs a connection to the browser vendor and could not reach it. Use the buttons.'
              : 'No microphone was found.',
        );
        setArmed(false);
        onEnabledRef.current(false);
      },
    });
    return () => handle?.stop();
  }, [listening, suspended, Ctor]);

  return (
    <section aria-label="Voice input" className="space-y-2">
      <Toggle
        label="Voice input"
        checked={listening}
        disabled={!Ctor}
        onChange={(on) => {
          setError(null);
          setArmed(on);
          onEnabledChange(on);
        }}
      />
      {!Ctor && (
        <p className="text-sm text-ds-muted">This browser does not support voice input. Use the buttons.</p>
      )}
      <p className="text-[13px] text-ds-muted">
        In some browsers speech recognition audio is processed by the browser vendor&apos;s servers.
      </p>
      {error && <Alert>{error}</Alert>}
    </section>
  );
}
