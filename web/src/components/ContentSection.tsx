import type { ReactNode } from 'react';
import { Card } from '@/components/ui';

/** One titled section of a public text page (About, Privacy, Disclaimer, Credits; CR-2.3). */
export function ContentSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <Card>
      <section aria-labelledby={id ? `${id}-title` : undefined} id={id}>
        <h2 id={id ? `${id}-title` : undefined} className="text-lg font-medium tracking-tight text-ds-text">
          {title}
        </h2>
        <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-ds-text">{children}</div>
      </section>
    </Card>
  );
}

/** Text column for the public pages: cards at a readable width. */
export function ContentColumn({ children }: { children: ReactNode }) {
  return <div className="max-w-3xl space-y-6">{children}</div>;
}

export const textLinkClass = 'font-medium text-ds-accent-text underline-offset-4 hover:underline';
