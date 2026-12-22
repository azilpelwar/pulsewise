import { Link } from 'react-router-dom';
import { APP_NAME } from '@/brand';
import { ContentColumn, ContentSection, textLinkClass } from '@/components/ContentSection';
import { VENDOR_NOTE } from '@/components/workout/VoiceInput';
import { PageShell } from '@/components/ui';
import { PRIVACY_LINE } from './Landing';

/** One "what is kept" row: a term and its explanation, stacked so long text reads well at 375 px. */
function Item({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <dt className="font-medium text-ds-text">{term}</dt>
      <dd className="mt-1 text-[15px] text-ds-muted">{children}</dd>
    </div>
  );
}

/**
 * Privacy (CR-2.3). Every statement here follows from the code: the tables in migrations/*.sql, the guest store
 * (web/src/data/guestStore.ts), the account delete (src/modules/profile/repo.ts deleteUser) and the coach inputs
 * (src/modules/coach/schemas.ts: numbers and enums, plus the CR-3 answer transcript). Keep it in step when any of
 * those change.
 */
export default function Privacy() {
  return (
    <PageShell title="Privacy" description="What is stored, where, and how to delete it.">
      <ContentColumn>
        <ContentSection id="video" title={PRIVACY_LINE}>
          <p>
            The camera picture is read by a pose model that runs inside your browser. No video, image or audio
            recording is sent to the {APP_NAME} server or stored anywhere. What the app keeps are numbers
            worked out from your movement, such as reps, timings and joint angles.
          </p>
          <p>
            If you add a phone as an extra camera, the same model runs on the phone. The phone sends the
            positions of 33 body points, not its picture, through this site&apos;s server to your workout
            screen. The server passes them on and does not store them. It keeps a random code for the
            connection, as a hash and without your name, that stops working after 3 hours at most.
          </p>
          <p>
            The pose model and its runtime are served from this site, and the page only connects to this
            site&apos;s own server.
          </p>
        </ContentSection>

        <ContentSection id="guest" title="Without an account">
          <p>
            Your workouts are not sent to the server. The page only asks the server for the app name and
            whether you are signed in, and passes body points through it if you add a phone camera. This
            browser&apos;s local storage keeps:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>your answers to the safety notice and readiness questions, and when you accepted them;</li>
            <li>
              your workouts: exercise, targets, and for each set the reps, partial reps, hold time, rep
              timings and joint angles, form issues, effort (1 to 10) and pain answer;
            </li>
            <li>your voice and camera settings, and your light or dark theme choice</li>
            <li>
              if you use a phone as an extra camera, on the computer and on the phone: the random codes that
              connect the two, until the workout ends or 3 hours have passed.
            </li>
          </ul>
          <p>
            The server also keeps short-lived counters by IP address, so requests cannot flood it, and its
            request log (see below).
          </p>
          <p>
            Clearing this site&apos;s data in your browser removes all of it. When you first sign in on this
            browser, these workouts and answers are moved to your account and removed from the browser.
          </p>
        </ContentSection>

        <ContentSection id="account" title="With an account, the server stores">
          <dl className="divide-y divide-ds-border">
            <Item term="Account">
              Your email address and when the account was created. There is no password.
            </Item>
            <Item term="Sign-in">
              Sign-in codes and links, stored only as hashes; they expire after 10 minutes. To keep you signed
              in, a hashed refresh token that matches a cookie in your browser; it expires 90 days after you
              last used the app. Expired codes and tokens are deleted by routine clean-up.
            </Item>
            <Item term="Profile">
              Display name, experience, goal, days per week, session length, and height and weight if you gave
              them. Your app settings (voice, camera mirror, developer options).
            </Item>
            <Item term="Safety answers">
              Your seven readiness answers, whether you confirmed clearance, and when you accepted the safety
              notice.
            </Item>
            <Item term="Plans">
              Your four-week plans and whether the coach model or the template made them.
            </Item>
            <Item term="Workouts">
              For each session: the exercises and targets, and when it started and finished. For each set: the
              exercise and set number, target, reps (left and right for lunges), partial reps, hold time,
              average rep time, the most common form issue, per-rep detail (duration, lowest and highest joint
              angle, form rules missed), your effort (1 to 10), your pain answer (none, mild discomfort or
              pain), the suggested next set, and the session summary.
            </Item>
            <Item term="Limits against abuse">
              Short-lived counters keyed by your account id, email address or IP address, so sign-in, the
              coach and other requests cannot be flooded. Old counters are deleted by routine clean-up.
            </Item>
            <Item term="Server logs">
              Each request is logged with its address, path and result, without passwords, codes, tokens or
              cookies. How long logs are kept depends on the hosting.
            </Item>
          </dl>
          <p>
            Sets you finish while the connection is down are kept in this browser until the server has them.
          </p>
        </ContentSection>

        <ContentSection id="others" title="What reaches other services">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <span className="font-medium">Sign-in email.</span> Your email address and the message with your
              code go through the mail provider that sends it.
            </li>
            <li>
              <span className="font-medium">Coach model.</span> If a hosted coach model is set up, it receives
              numbers and fixed choices only (for example experience, goal, days per week, reps, effort, pain
              answer and form issue) to plan your workouts and suggest the next set. Never your name, email or
              anything you typed. The safety notice tells you when this applies. A pain answer after a set is
              handled by the app&apos;s own rules and is not sent for the next-set suggestion.
            </li>
            <li>
              <span className="font-medium">Spoken answers, signed in only.</span> When you are signed in and
              a hosted model is set up, the text of a spoken answer after a set (for example &ldquo;my left
              knee felt off&rdquo;, at most 200 characters, never audio or video) is sent to it so the app can
              understand free answers. It answers with fixed choices only (effort, pain, where it hurts, what
              next). The text is not stored by {APP_NAME}; the server log records only that a request was
              made. The app&apos;s own rules still decide: any pain stops the exercise, and the model can only
              make a pain answer more cautious. Without an account, answers are matched in your browser only.
            </li>
            <li>
              <span className="font-medium">Voice input.</span> {VENDOR_NOTE} The app itself records and
              uploads nothing. You can turn voice input off in Settings or in the workout.
            </li>
          </ul>
        </ContentSection>

        <ContentSection id="delete" title="How to delete your account">
          <p>
            Signed in, open{' '}
            <Link to="/settings" className={textLinkClass}>
              Settings
            </Link>{' '}
            and choose <span className="font-medium">Delete account</span> at the bottom. The app emails a
            code to your address; enter it to confirm. Your account, profile, safety answers, plans, workouts
            and sets, sign-in tokens and codes, and the counters keyed by your email are deleted at once. This
            cannot be undone. Other short-lived counters are removed by the routine clean-up.
          </p>
          <p>
            To delete a single workout, open it from History and choose Delete. Server logs and the mail
            provider&apos;s records are not part of the account and are not removed by this.
          </p>
        </ContentSection>
      </ContentColumn>
    </PageShell>
  );
}
