import { Button } from '@/components/ui';
import type { CaptionState } from './conversation';

interface Props {
  caption: CaptionState;
  /** The microphone hears right now (voice input on, not speaking). */
  listening: boolean;
  onChoose: (choiceId: string) => void;
}

/**
 * CR-1.12: every spoken prompt of the post-set dialog as text, with the same choices as buttons. A tap answers like
 * the spoken word. The text sits in a polite live region so a screen reader hears each new prompt.
 */
export function DialogCaption({ caption, listening, onChoose }: Props) {
  const { note, prompt, choices, waitingForTap, tapHint } = caption;
  return (
    <section
      aria-label="Coach question"
      className="space-y-3 rounded-ds-md border border-ds-border bg-ds-card p-4"
    >
      <div role="status" aria-live="polite" aria-label="Coach says" className="space-y-1">
        {note && <p className="text-[15px] leading-relaxed text-ds-text">{note}</p>}
        {prompt && <p className="text-lg font-medium tracking-tight text-ds-text">{prompt}</p>}
      </div>
      {choices.length > 0 && (
        <div role="group" aria-label="Answers" className="flex flex-wrap gap-2">
          {choices.map((c) => (
            <Button key={c.id} variant="secondary" size="sm" onClick={() => onChoose(c.id)}>
              {c.label}
            </Button>
          ))}
        </div>
      )}
      <p className="text-[13px] text-ds-muted">
        {waitingForTap ? tapHint : listening ? 'Listening. Answer out loud or tap.' : 'Tap an answer.'}
      </p>
    </section>
  );
}
