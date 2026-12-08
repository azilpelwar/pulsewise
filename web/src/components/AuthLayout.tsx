import type { ReactNode } from 'react';
import { BrandMark, Card, NarrowShell } from '@/components/ui';

/** Shared frame for Login and Register: brand, one h1, and the form card. */
export default function AuthLayout({
  appName,
  title,
  description,
  children,
}: {
  appName: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <NarrowShell>
      <div className="mb-6 flex items-center gap-3">
        <BrandMark size={32} icon="home" />
        <span className="text-[15px] font-medium text-ds-text">{appName}</span>
      </div>
      <Card>
        <h1 className="text-[28px] font-medium tracking-tight text-ds-text sm:text-[30px]">{title}</h1>
        {description && <p className="mt-2 text-sm text-ds-muted">{description}</p>}
        <div className="mt-6">{children}</div>
      </Card>
    </NarrowShell>
  );
}
