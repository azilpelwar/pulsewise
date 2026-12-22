import { useMemo } from 'react';
import { encode } from 'uqr';

/**
 * A QR code as one SVG path. Always black on white, also in the dark theme: many scanners do not read an inverted
 * code, so this is the one place that does not follow the theme.
 */
export function QrCode({ value, label, size = 208 }: { value: string; label: string; size?: number }) {
  const { path, n } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 3 });
    let d = '';
    qr.data.forEach((row, y) => row.forEach((on, x) => (d += on ? `M${x} ${y}h1v1h-1z` : '')));
    return { path: d, n: qr.size };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${n} ${n}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded-ds-sm"
    >
      <rect width={n} height={n} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
