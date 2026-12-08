import { useEffect } from 'react';
import { useMatches } from 'react-router-dom';
import { pageTitle } from '@/brand';
import { useIsGuest } from '@/hooks/useAuth';

/** A route's `handle.title`: the page name, or one per kind of visitor (`/` is the landing page or Today). */
export type RouteTitle = string | { guest: string | null; user: string };
export interface RouteHandle {
  title?: RouteTitle;
}

/** Sets the browser tab title from the deepest route that names one: "<Page> · Pulsewise" (CR-2.1). */
export default function DocumentTitle() {
  const matches = useMatches();
  const guest = useIsGuest();
  const title = [...matches].reverse().find((m) => (m.handle as RouteHandle | undefined)?.title !== undefined)
    ?.handle as RouteHandle | undefined;
  const t = title?.title;
  const page = t === undefined ? null : typeof t === 'string' ? t : guest ? t.guest : t.user;
  useEffect(() => {
    document.title = pageTitle(page ?? undefined);
  }, [page]);
  return null;
}
