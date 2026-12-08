import { APP_NAME } from '@/brand';
import { ContentColumn, ContentSection } from '@/components/ContentSection';
import { PageShell } from '@/components/ui';
import { SAFETY_POINTS } from '@/content/safety';

/**
 * Disclaimer (CR-2.3): the onboarding safety notice (FR-2), from the same source as Onboarding step 1, so the two
 * never differ. Public, static, no API call.
 */
export default function Disclaimer() {
  return (
    <PageShell title="Disclaimer" description="Read this before you exercise with the app.">
      <ContentColumn>
        <ContentSection id="safety" title="Safety notice">
          <p>Everyone accepts this notice before their first workout:</p>
          <ul className="list-disc space-y-2 pl-5">
            {SAFETY_POINTS.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </ContentSection>
        <ContentSection id="limits" title="What the app can and cannot do">
          <p>
            {APP_NAME} counts reps and points out common form mistakes from what a pose model sees through
            your camera. The model can be wrong, for example in poor light or when part of your body is out of
            view. The suggested next set comes from simple rules or a language model, not from a doctor,
            physiotherapist or trainer who knows you.
          </p>
          <p>
            Before the first workout the app also asks seven readiness questions. If you answer yes to any of
            them, get clearance from a doctor first.
          </p>
        </ContentSection>
      </ContentColumn>
    </PageShell>
  );
}
