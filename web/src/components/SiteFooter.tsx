import { Link } from 'react-router-dom';
import { APP_NAME } from '@/brand';

/** The public pages (CR-2.3), linked from every page in the app shell and from the sign-in screens. */
export const PUBLIC_PAGES = [
  { to: '/about', label: 'About' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/disclaimer', label: 'Disclaimer' },
  { to: '/credits', label: 'Credits' },
] as const;

export function SiteFooterLinks() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2">
      {PUBLIC_PAGES.map((p) => (
        <li key={p.to}>
          <Link
            to={p.to}
            className="rounded-ds text-sm text-ds-muted underline-offset-4 transition-colors duration-200 hover:text-ds-text hover:underline"
          >
            {p.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Footer under every app-shell page: the public page links and one line on what this is. */
export default function SiteFooter() {
  return (
    <footer className="border-t border-ds-border bg-ds-card">
      <div className="mx-auto flex max-w-ds flex-wrap items-center justify-between gap-4 px-6 py-6">
        <nav aria-label="About this site">
          <SiteFooterLinks />
        </nav>
        <p className="text-sm text-ds-muted">{APP_NAME} is a personal, non-commercial project.</p>
      </div>
    </footer>
  );
}
