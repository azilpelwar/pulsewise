import { useState } from 'react';
import { ApiError } from '@/api/client';
import type { Pain, Recommendation } from '@/api/types';
import { Alert, Button, Dialog, RadioGroup, Spinner } from '@/components/ui';
import type { SaveVerdict } from '@/vision/pendingSets';

export interface FeedbackSummary {
  mode: 'reps' | 'hold';
  repsDone: number;
  partialReps: number;
  /** Null when the set had no reps. */
  avgRepMs: number | null;
  holdSeconds: number;
  repsLeft: number | null;
  repsRight: number | null;
  /** The top form issue as its cue text. */
  topIssue: string | null;
}

export interface FeedbackResult {
  /** The set reached the server. False: it is kept on this device (or was refused). */
  saved: boolean;
  rpe: number;
  pain: Pain;
  recommendation: Recommendation | null;
}

interface Props {
  open: boolean;
  exerciseName: string;
  summary: FeedbackSummary;
  /** Answers to start from (a voice command such as "pain"); the user still confirms with Continue. */
  initial?: { rpe?: number; pain?: Pain };
  save: (rpe: number, pain: Pain) => Promise<SaveVerdict>;
  /** The next-set recommendation, or null when there is no next set to plan. Rejects with the API's error. */
  recommend: (rpe: number, pain: Pain) => Promise<Recommendation | null>;
  onClose: (result: FeedbackResult) => void;
  /** Label of the button that closes after the recommendation (a function when it depends on the answers). */
  doneLabel?: string | ((r: { pain: Pain; recommendation: Recommendation | null }) => string);
}

const RPE_LABEL = (n: number) =>
  n <= 2
    ? 'Very easy'
    : n <= 4
      ? 'Easy'
      : n <= 6
        ? 'Moderate'
        : n <= 8
          ? 'Hard'
          : n === 9
            ? 'Very hard'
            : 'Max effort';
const RPE_OPTIONS = Array.from({ length: 10 }, (_, i) => ({
  value: String(i + 1),
  label: `${i + 1} · ${RPE_LABEL(i + 1)}`,
}));
const PAIN_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'mild_discomfort', label: 'Mild discomfort' },
  { value: 'pain', label: 'Pain' },
];

/** The stop message when the server could not say it (set queued or refused): the same words as the rules engine's. */
export const PAIN_STOP_MESSAGE = 'Rest now. Do not continue this exercise today.';

type Stage = 'form' | 'saving' | 'save-failed' | 'save-dropped' | 'recommending' | 'rec-error' | 'shown';

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm text-ds-muted">{term}</dt>
      <dd className="text-[15px] font-medium tabular-nums text-ds-text">{value}</dd>
    </div>
  );
}

/** UI-6: the set summary, RPE and pain (FR-29); Continue saves the set, then shows the next-set recommendation. */
export function SetFeedback({
  open,
  exerciseName,
  summary,
  initial,
  save,
  recommend,
  onClose,
  doneLabel = 'Start rest',
}: Props) {
  const [rpe, setRpe] = useState<string | undefined>(initial?.rpe ? String(initial.rpe) : undefined);
  const [pain, setPain] = useState<string | undefined>(initial?.pain);
  const [stage, setStage] = useState<Stage>('form');
  const [message, setMessage] = useState('');
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [saved, setSaved] = useState(false);

  const ready = rpe !== undefined && pain !== undefined;
  const answers = () => ({ rpe: Number(rpe), pain: pain as Pain });

  async function getRecommendation() {
    const a = answers();
    setStage('recommending');
    try {
      setRec(await recommend(a.rpe, a.pain));
      setStage('shown');
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'The recommendation could not be loaded.');
      setStage('rec-error');
    }
  }

  async function saveAndRecommend() {
    const a = answers();
    setStage('saving');
    const verdict = await save(a.rpe, a.pain);
    if (verdict.kind === 'saved') {
      setSaved(true);
      await getRecommendation();
    } else if (verdict.kind === 'queued') {
      setStage('save-failed');
    } else {
      setMessage(verdict.message);
      setStage('save-dropped');
    }
  }

  const finish = (wasSaved: boolean, recommendation: Recommendation | null) =>
    onClose({ saved: wasSaved, ...answers(), recommendation });

  const painStop = pain === 'pain';
  const busy = stage === 'saving' || stage === 'recommending';
  const avg = summary.avgRepMs === null ? null : `${(summary.avgRepMs / 1000).toFixed(1)} s`;

  return (
    <Dialog open={open} onClose={() => undefined} title="Set done" dismissible={false}>
      <div className="space-y-5">
        <dl
          className="divide-y divide-ds-border rounded-ds-md border border-ds-border px-4"
          aria-label={`${exerciseName} summary`}
        >
          {summary.mode === 'reps' ? (
            <>
              <Row term="Reps" value={String(summary.repsDone)} />
              {summary.repsLeft !== null && summary.repsRight !== null && (
                <Row term="Left / right" value={`${summary.repsLeft} / ${summary.repsRight}`} />
              )}
              <Row term="Partial reps" value={String(summary.partialReps)} />
              {avg && <Row term="Average rep time" value={avg} />}
            </>
          ) : (
            <Row term="Hold time" value={`${summary.holdSeconds} s`} />
          )}
          {summary.topIssue && <Row term="Top form issue" value={summary.topIssue} />}
        </dl>

        {stage === 'form' || busy || stage === 'save-failed' || stage === 'save-dropped' ? (
          <div className="space-y-4">
            <RadioGroup
              legend="How hard was that set? (effort, 1 to 10)"
              name="rpe"
              options={RPE_OPTIONS}
              value={rpe}
              onChange={setRpe}
            />
            <RadioGroup
              legend="Any pain?"
              name="pain"
              options={PAIN_OPTIONS}
              value={pain}
              onChange={setPain}
            />
          </div>
        ) : null}

        {busy && (
          <p role="status" className="flex items-center gap-3 text-sm text-ds-muted">
            <Spinner label={stage === 'saving' ? 'Saving set' : 'Loading recommendation'} />
            {stage === 'saving' ? 'Saving your set…' : 'Getting your next-set recommendation…'}
          </p>
        )}

        {stage === 'save-failed' && (
          <Alert title="Could not reach the server">
            This set is kept on this device and will be saved when you are back online.
          </Alert>
        )}
        {stage === 'save-dropped' && <Alert title="This set was not saved">{message}</Alert>}
        {stage === 'rec-error' && <Alert title="No recommendation yet">{message}</Alert>}
        {painStop && (stage === 'save-failed' || stage === 'save-dropped' || stage === 'rec-error') && (
          <p role="status" className="text-sm font-medium text-ds-text">
            {PAIN_STOP_MESSAGE} This exercise is stopped for today.
          </p>
        )}

        {stage === 'shown' && <RecommendationView rec={rec} />}

        <div className="flex flex-wrap justify-end gap-2">
          {(stage === 'save-failed' || stage === 'save-dropped') && (
            <Button variant="secondary" onClick={() => finish(false, null)}>
              Continue without saving now
            </Button>
          )}
          {stage === 'save-failed' && <Button onClick={() => void saveAndRecommend()}>Try again</Button>}
          {stage === 'rec-error' && (
            <>
              <Button variant="secondary" onClick={() => finish(true, null)}>
                {painStop ? 'Next exercise' : 'Continue with the plan'}
              </Button>
              <Button onClick={() => void getRecommendation()}>Try again</Button>
            </>
          )}
          {(stage === 'form' || stage === 'saving') && (
            <Button disabled={!ready} loading={stage === 'saving'} onClick={() => void saveAndRecommend()}>
              Continue
            </Button>
          )}
          {stage === 'recommending' && (
            <Button loading disabled>
              Continue
            </Button>
          )}
          {stage === 'shown' && (
            <Button onClick={() => finish(saved, rec)}>
              {typeof doneLabel === 'function'
                ? doneLabel({ pain: answers().pain, recommendation: rec })
                : doneLabel}
            </Button>
          )}
        </div>
        {stage === 'form' && !ready && (
          <p className="text-right text-[13px] text-ds-muted">
            Choose an effort and a pain answer to continue.
          </p>
        )}
      </div>
    </Dialog>
  );
}

function RecommendationView({ rec }: { rec: Recommendation | null }) {
  if (!rec) {
    return (
      <p role="status" className="text-[15px] text-ds-text">
        Set saved.
      </p>
    );
  }
  const stop = rec.action === 'stop_exercise';
  return (
    <section
      aria-label="Next set"
      className="space-y-2 rounded-ds-md border border-ds-border bg-ds-canvas p-4"
    >
      <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Next set</p>
      <p role="status" className="text-[15px] text-ds-text">
        {rec.message}
      </p>
      {stop ? (
        <p className="text-sm font-medium text-ds-text">This exercise is stopped for today.</p>
      ) : (
        <p className="text-sm tabular-nums text-ds-text">
          {rec.targetReps !== undefined ? `${rec.targetReps} reps` : `${rec.targetSeconds ?? ''} s hold`}
          {rec.restSeconds !== undefined ? ` · Rest ${rec.restSeconds} s` : ''}
        </p>
      )}
      {rec.clamped && !stop && (
        <p className="text-[13px] text-ds-muted">
          Adjusted to stay within safe limits: {rec.clampedBy.map((c) => c.replaceAll('_', ' ')).join(', ')}.
        </p>
      )}
      <p className="text-[13px] text-ds-muted">from {rec.source}</p>
    </section>
  );
}
