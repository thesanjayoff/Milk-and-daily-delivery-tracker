import { useEffect, useState } from 'react';
import { generateQrSvg } from '../domain/exports';

export function QrBox({ value, size = 180, label }: { value: string; size?: number; label: string }) {
  const [svg, setSvg] = useState<string>('');

  useEffect(() => {
    let alive = true;
    generateQrSvg(value, size)
      .then((res) => {
        if (alive) setSvg(res);
      })
      .catch(() => {
        if (alive) setSvg('');
      });
    return () => {
      alive = false;
    };
  }, [value, size]);

  if (!svg) return null;
  return (
    <div className="qr-wrap" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />
  );
}
