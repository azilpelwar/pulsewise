import { Link } from 'react-router-dom';
import { APP_NAME } from '@/brand';
import { ContentColumn, ContentSection, textLinkClass } from '@/components/ContentSection';
import { PageShell } from '@/components/ui';
import { GUEST_EXERCISES } from '@/data/guestStore';

/** About (CR-2.3): what Pulsewise is and who made it. Public, static, no API call. */
export default function About() {
  return (
    <PageShell title="About" description={`What ${APP_NAME} is and who made it.`}>
      <ContentColumn>
        <ContentSection id="what" title={`What ${APP_NAME} is`}>
          <p>
            {APP_NAME} is a coach for simple bodyweight exercise that runs in your browser. Put your laptop in
            front of you, pick an exercise ({GUEST_EXERCISES.map((e) => e.name.toLowerCase()).join(', ')}) and
            start. A pose model running on your device follows your joints through the webcam, counts your
            reps or times your hold, and gives short spoken cues about your form.
          </p>
          <p>
            After each set it asks how hard it was and whether anything hurt, and suggests the next set. You
            can answer by voice or with the buttons. It is made for beginners and people returning to
            exercise.
          </p>
          <p>
            You can use it without an account: your workouts then stay in this browser. Signing in with your
            email (no password) adds a four-week plan and your history on any device.
          </p>
        </ContentSection>

        <ContentSection id="who" title="Who made it">
          <p>
            {APP_NAME} is a personal, non-commercial project made by Ankur Zilpelwar. There are no ads and
            nothing to buy.
          </p>
          <p>
            <a href="https://zilpelwar.com" className={textLinkClass} rel="noopener">
              zilpelwar.com
            </a>
          </p>
        </ContentSection>

        <ContentSection id="more" title="More">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <Link to="/privacy" className={textLinkClass}>
                Privacy
              </Link>
              : what is stored, and how to delete your account.
            </li>
            <li>
              <Link to="/disclaimer" className={textLinkClass}>
                Disclaimer
              </Link>
              : this is not medical advice.
            </li>
            <li>
              <Link to="/credits" className={textLinkClass}>
                Credits
              </Link>
              : the pose model, the font and the icons, with their licences.
            </li>
          </ul>
        </ContentSection>
      </ContentColumn>
    </PageShell>
  );
}
