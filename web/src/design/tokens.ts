/**
 * Design tokens for code that cannot use Tailwind classes (charts, canvas, inline SVG).
 * Copied to web/src/design/tokens.ts by /scaffold. Values mirror tokens.css: change both together.
 */

export type ThemeName = 'light' | 'dark';

export interface Palette {
  canvas: string;
  card: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  success: string;
  danger: string;
}

export const lightPalette: Palette = {
  canvas: '#f7f8fa',
  card: '#ffffff',
  border: '#e2e4e9',
  text: '#14161a',
  muted: '#5c6270',
  accent: '#2563eb',
  accentText: '#2563eb',
  success: '#047857',
  danger: '#b91c1c',
};

export const darkPalette: Palette = {
  canvas: '#0f1115',
  card: '#181b21',
  border: '#2a2e37',
  text: '#edeef0',
  muted: '#9a9fa8',
  accent: '#2563eb',
  accentText: '#60a5fa',
  success: '#10b981',
  danger: '#f87171',
};

export function getPalette(theme: ThemeName): Palette {
  return theme === 'dark' ? darkPalette : lightPalette;
}

/**
 * Chart series colours, in order: accent, then blue steps, then slate neutrals.
 * Never a rainbow. success/danger are for positive/negative meaning only, not for series.
 */
export const SERIES_COLORS = ['#2563eb', '#60a5fa', '#93c5fd', '#64748b', '#94a3b8', '#cbd5e1'] as const;

/** Tint a hex colour, e.g. for icon wells and soft washes: withAlpha(palette.accent, 0.1). */
export function withAlpha(hex: string, alpha: number): string {
  const raw = hex.replace('#', '');
  if (raw.length !== 6) return hex;
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ---- Theme plumbing (used by ThemeToggle and the pre-paint script in index.html) ----

export const THEME_STORAGE_KEY = 'theme';

export function readStoredTheme(): ThemeName | null {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function getSystemTheme(): ThemeName {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function getAppliedTheme(): ThemeName {
  const v = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
  return v === 'light' || v === 'dark' ? v : getSystemTheme();
}

function setThemeAttribute(theme: ThemeName): void {
  document.documentElement.setAttribute('data-theme', theme);
  window.dispatchEvent(new CustomEvent<ThemeName>('themechange', { detail: theme }));
}

/**
 * The user picked a theme with the toggle. Picking the theme the system already uses clears the stored choice, so
 * the app goes back to following the system setting; picking the other one is remembered.
 * Notifies non-React listeners (charts) with a `themechange` event.
 */
export function applyTheme(theme: ThemeName): void {
  try {
    if (theme === getSystemTheme()) window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // storage blocked: the choice lasts for this page view
  }
  setThemeAttribute(theme);
}

/**
 * Follow the system setting live: while the user has no stored choice, an OS switch between light and dark
 * (prefers-color-scheme) re-themes the open app. No system preference, or no matchMedia: light.
 * Call once at startup (main.tsx). Returns a function that stops listening.
 */
export function watchSystemTheme(): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (readStoredTheme() === null) setThemeAttribute(mq.matches ? 'dark' : 'light');
  };
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
