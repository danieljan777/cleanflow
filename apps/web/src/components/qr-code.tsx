"use client";

import { useMemo } from "react";
import { encode } from "uqr";

/**
 * Kod QR rysowany w przeglądarce jako własny <svg> (jedna ścieżka z modułów macierzy).
 * Celowo bez `renderSVG` + `dangerouslySetInnerHTML`: żadnego surowego HTML (CSP, XSS),
 * a sekret 2FA nie trafia do żadnego serwera generującego obrazki.
 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: "M", border: 2 });
    let d = "";
    qr.data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) d += `M${String(x)} ${String(y)}h1v1h-1z`;
      });
    });
    return { size: qr.size, path: d };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="mfa-qr"
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      shapeRendering="crispEdges"
      className="size-56 rounded-card border border-line bg-white"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
