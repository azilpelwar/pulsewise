import { useEffect, useState } from 'react';

/** True while the window is at least `px` wide. Re-checks on resize (a few events, not per frame). */
export function useMinWidth(px: number): boolean {
  const [ok, setOk] = useState(() => window.innerWidth >= px);
  useEffect(() => {
    const check = () => setOk(window.innerWidth >= px);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [px]);
  return ok;
}
