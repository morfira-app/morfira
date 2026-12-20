import { useMemo } from 'react';
import { qrLayout } from '@morfira/report-renderer';

/** The QR code as an SVG grid. Same generation as the QR block of the reports (`qrcode`, MIT). */
export function QrBild({
  wert,
  groesse = 176,
  testId = 'qr-bild',
  beschriftung,
}: {
  wert: string;
  groesse?: number;
  testId?: string;
  /**
   * What a screen reader says instead of the content. Needed where the content is a secret — the
   * address of a second factor carries its key (ADR 0616); the default reads the value out.
   */
  beschriftung?: string;
}) {
  const qr = useMemo(() => qrLayout(wert), [wert]);
  if (qr.size === 0) return null;
  const rand = 4;
  const seite = qr.size + 2 * rand;
  return (
    <svg
      data-testid={testId}
      role="img"
      aria-label={beschriftung ?? wert}
      width={groesse}
      height={groesse}
      viewBox={`0 0 ${seite} ${seite}`}
      shapeRendering="crispEdges"
    >
      <rect width={seite} height={seite} fill="#fff" />
      {qr.rects.map((r, i) => (
        <rect key={i} x={r.x + rand} y={r.y + rand} width={r.w} height={r.h} fill="#000" />
      ))}
    </svg>
  );
}

/** A fingerprint in groups of eight bytes each, so it can be compared piece by piece on the device. */
export function inGruppen(fp: string): string[] {
  const teile = fp.split(':');
  const gruppen: string[] = [];
  for (let i = 0; i < teile.length; i += 8) gruppen.push(teile.slice(i, i + 8).join(':'));
  return gruppen;
}
