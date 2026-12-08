import { Button } from '@/components/ui';
import type { VoiceCommand } from '@/vision/voice';

export type CommandStatus = 'inactive' | 'running' | 'paused';

const BUTTONS: { command: VoiceCommand; label: string; when: (s: CommandStatus) => boolean }[] = [
  { command: 'pause', label: 'Pause', when: (s) => s === 'running' },
  { command: 'resume', label: 'Resume', when: (s) => s === 'paused' },
  { command: 'end-set', label: 'End set', when: (s) => s !== 'inactive' },
  { command: 'too-easy', label: 'Too easy', when: (s) => s !== 'inactive' },
  { command: 'too-hard', label: 'Too hard', when: (s) => s !== 'inactive' },
  { command: 'pain', label: 'Pain', when: (s) => s !== 'inactive' },
];

/** Every voice command (FR-26) as a button doing the same thing. */
export function SetCommands({
  status,
  onCommand,
}: {
  status: CommandStatus;
  onCommand: (c: VoiceCommand) => void;
}) {
  return (
    <div role="group" aria-label="Set commands" className="grid grid-cols-2 gap-2">
      {BUTTONS.map((b) => (
        <div key={b.command} className={b.command === 'end-set' ? 'col-span-2' : ''}>
          <Button
            variant={b.command === 'pain' ? 'danger' : 'secondary'}
            size="sm"
            className="w-full"
            disabled={!b.when(status)}
            onClick={() => onCommand(b.command)}
          >
            {b.label}
          </Button>
        </div>
      ))}
    </div>
  );
}
