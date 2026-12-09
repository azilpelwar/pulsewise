import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import repCounting from '@/assets/rep-counting.png';
import { APP_NAME } from '@/brand';
import { Card, CardHeader, Icon, IconWell, PageShell, buttonClasses } from '@/components/ui';
import { GUEST_EXERCISES, guestStore } from '@/data/guestStore';

/** The line Ankur asked for, word for word (CR-2.2). */
export const PRIVACY_LINE =
  'Video never leaves your browser; only numbers and the text of spoken answers reach the server';

const linkClass = 'font-medium text-ds-accent-text underline-offset-4 hover:underline';

/** Workouts kept in this browser without an account (guest mode, CR-1.7); re-read when another tab writes. */
function useGuestWorkoutCount(): number {
  return useSyncExternalStore(
    (onChange) => guestStore.subscribe(onChange),
    () => guestStore.read().sessions.length,
  );
}

const STEPS: { title: string; text: string }[] = [
  {
    title: 'Pick an exercise',
    text: `${GUEST_EXERCISES.map((e) => e.name).join(', ')}. Set how many sets and reps you want.`,
  },
  {
    title: 'Stand back from your laptop',
    text: 'The camera needs to see your whole body. A pose model in your browser follows your joints.',
  },
  {
    title: 'Exercise and listen',
    text: 'It counts your reps, gives short spoken form cues, and asks how hard the set was and whether anything hurt.',
  },
  {
    title: 'Keep a plan if you like',
    text: 'Sign in with your email, no password, to get a four-week plan and your history on any device.',
  },
];

/**
 * Public landing page (CR-2.2): what Pulsewise does, a picture of rep counting taken from the app itself, the
 * privacy line, and the way in. Shown at `/` to visitors who are not signed in; signed-in users get Today there.
 */
export default function Landing() {
  const saved = useGuestWorkoutCount();
  const returning = saved > 0;

  return (
    <PageShell
      title={APP_NAME}
      description="A camera coach for simple bodyweight exercise at your laptop. It counts your reps, checks your form and talks you through each set. No account needed."
      actions={
        <>
          <Link to="/login" className={buttonClasses({ variant: 'secondary' })}>
            Sign in
          </Link>
          <Link to="/start" className={buttonClasses({ variant: 'primary' })}>
            {returning ? 'Continue' : 'Start a workout'}
          </Link>
        </>
      }
    >
      {returning && (
        <p className="text-sm text-ds-muted" role="status">
          {saved === 1 ? 'One workout is' : `${saved} workouts are`} saved in this browser. Continue where you
          left off, or{' '}
          <Link to="/login" className={linkClass}>
            sign in
          </Link>{' '}
          to keep {saved === 1 ? 'it' : 'them'} in an account.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card flush className="overflow-hidden lg:col-span-3">
          <figure>
            <img
              src={repCounting}
              width={1280}
              height={720}
              className="block h-auto w-full border-b border-ds-border"
              alt="The Pulsewise workout screen counting squats: a skeleton of the tracked pose is drawn over the camera picture, and the side panel shows the rep count, 3, with the target of 8 reps and the cue “Chest up”."
            />
            <figcaption className="px-6 py-4 text-sm text-ds-muted">
              A real screenshot of the workout screen counting squats. It was made with the browser&apos;s
              test camera and a recorded pose, so no person is shown.
            </figcaption>
          </figure>
        </Card>

        <Card flush className="lg:col-span-2">
          <CardHeader title="How it works" />
          <ol className="divide-y divide-ds-border">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4 px-6 py-4">
                <span className="text-sm font-medium tabular-nums text-ds-muted" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-medium text-ds-text">{s.title}</h3>
                  <p className="mt-1 text-sm text-ds-muted">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      <Card>
        <div className="flex items-start gap-4">
          <IconWell>
            <Icon name="lock" size={18} />
          </IconWell>
          <div className="min-w-0">
            <h2 className="text-lg font-medium tracking-tight text-ds-text">{PRIVACY_LINE}</h2>
            <p className="mt-1 text-sm text-ds-muted">
              The pose model runs on your device. Without an account, your workouts stay in this browser and
              no workout data is sent. With an account, the server keeps reps, effort and pain answers, never
              pictures.{' '}
              <Link to="/privacy" className={linkClass}>
                What is stored
              </Link>
            </p>
          </div>
        </div>
      </Card>

      <p className="text-sm text-ds-muted">
        Not medical advice. Stop if you feel pain.{' '}
        <Link to="/disclaimer" className={linkClass}>
          Read the disclaimer
        </Link>
      </p>
    </PageShell>
  );
}
