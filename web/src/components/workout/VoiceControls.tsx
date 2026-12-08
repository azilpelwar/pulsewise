import { Range, Select, Toggle } from '@/components/ui';
import type { VoiceSettings } from '@/vision/voice';

interface Props {
  settings: VoiceSettings;
  /** Names of the browser's voices. */
  voices: string[];
  /** The last spoken cue, as text. */
  cue: string | null;
  /** The browser can speak at all. */
  supported: boolean;
  onChange: (patch: Partial<VoiceSettings>) => void;
}

/** FR-24, FR-25: the cue as text (always), mute, volume, voice and rep-number speech. Changes are the caller's to save. */
export function VoiceControls({ settings, voices, cue, supported, onChange }: Props) {
  return (
    <section aria-label="Voice" className="space-y-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Coach</p>
      <div
        role="status"
        aria-label="Coach cue"
        aria-live="polite"
        className="min-h-14 rounded-ds-md border border-ds-border bg-ds-canvas px-3 py-2 text-[15px] text-ds-text"
      >
        {cue ?? <span className="text-ds-muted">Cues appear here.</span>}
      </div>
      {!supported && (
        <p className="text-sm text-ds-muted">
          This browser does not speak cues. They still show here as text.
        </p>
      )}
      <Toggle label="Mute voice" checked={settings.muted} onChange={(muted) => onChange({ muted })} />
      <Range
        label="Volume"
        value={settings.volume}
        min={0}
        max={1}
        step={0.05}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={(volume) => onChange({ volume })}
      />
      <Select
        label="Voice"
        value={settings.voiceName ?? ''}
        options={[{ value: '', label: 'Browser default' }, ...voices.map((v) => ({ value: v, label: v }))]}
        onChange={(e) => onChange({ voiceName: e.target.value || null })}
      />
      <Toggle
        label="Speak rep numbers"
        checked={settings.speakReps}
        onChange={(speakReps) => onChange({ speakReps })}
      />
    </section>
  );
}
