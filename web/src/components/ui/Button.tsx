import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-ds font-medium transition-colors duration-200 ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

const variants: Record<Variant, string> = {
  // One primary per screen: the main action.
  primary: 'bg-ds-accent text-white hover:brightness-90',
  secondary:
    'border border-ds-border bg-transparent text-ds-text hover:border-ds-border-strong hover:bg-ds-canvas',
  ghost: 'text-ds-muted hover:bg-ds-canvas hover:text-ds-text',
  // Destructive actions are outlined, not a red slab.
  danger: 'border border-ds-danger-border bg-ds-danger-soft text-ds-danger hover:border-ds-danger',
};

const sizes: Record<Size, string> = {
  sm: 'px-3 py-2 text-sm',
  md: 'px-5 py-2.5 text-[15px]',
  lg: 'px-6 py-3.5 text-base',
};

/**
 * Button classes for something that is not a <button>, e.g. your router's link:
 * `<Link to="/new" className={buttonClasses({ variant: 'primary' })}>New</Link>`.
 */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
}: { variant?: Variant; size?: Size } = {}): string {
  return `${base} ${variants[variant]} ${sizes[size]}`;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  /** Disables the button and shows a spinner: use while a request is in flight (no double submits). */
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={loading || disabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <span
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      ) : (
        icon
      )}
      {children}
    </button>
  );
}

interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
}

/**
 * A link that looks like a `Button`: use when the action goes somewhere (another screen, a download, an external
 * page) rather than doing something. For client-side routes, put `buttonClasses()` on your router's link instead.
 */
export function ButtonLink({
  variant = 'primary',
  size = 'md',
  icon,
  className = '',
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <a className={`${buttonClasses({ variant, size })} ${className}`} {...props}>
      {icon}
      {children}
    </a>
  );
}
