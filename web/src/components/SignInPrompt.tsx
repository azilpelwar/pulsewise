import { Link } from 'react-router-dom';
import { Card, EmptyState, buttonClasses, type IconName } from '@/components/ui';

/**
 * What a guest sees instead of data that needs an account (CR-1.8): one "Sign in with email" action. Sits right under
 * the page h1 by default; pass `headingLevel={3}` inside a section.
 */
export function SignInPrompt({
  icon = 'lock',
  description,
  headingLevel = 2,
}: {
  icon?: IconName;
  description: string;
  headingLevel?: 2 | 3;
}) {
  return (
    <Card flush>
      <EmptyState
        icon={icon}
        headingLevel={headingLevel}
        title="Sign in with email"
        description={description}
        action={
          <Link to="/login" className={buttonClasses({ variant: 'primary' })}>
            Sign in with email
          </Link>
        }
      />
    </Card>
  );
}
