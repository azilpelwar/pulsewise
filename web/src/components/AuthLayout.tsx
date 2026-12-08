import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SiteFooterLinks } from '@/components/SiteFooter';
import { BrandMark, Card, NarrowShell } from '@/components/ui';

/** Shared frame for Login and Login link: brand (a link to the landing page), one h1, the form card, the public pages. */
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
      <Link to="/" className="mb-6 flex w-fit items-center gap-3 rounded-ds">
        <BrandMark size={32} icon="home" />
        <span className="text-[15px] font-medium text-ds-text">{appName}</span>
      </Link>
      <Card>
        <h1 className="text-[28px] font-medium tracking-tight text-ds-text sm:text-[30px]">{title}</h1>
        {description && <p className="mt-2 text-sm text-ds-muted">{description}</p>}
        <div className="mt-6">{children}</div>
      </Card>
      <nav aria-label="About this site" className="mt-6">
        <SiteFooterLinks />
      </nav>
    </NarrowShell>
  );
}
