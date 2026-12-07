'use client';

import React, { useState } from 'react';
import { getCountryInfo } from '@/lib/countries';

export function CountryFlag({
  code,
  size = 18,
  showName = false,
  className = '',
}: {
  code?: string | null;
  size?: number;
  showName?: boolean;
  className?: string;
}) {
  const info = getCountryInfo(code);
  const [imgFailed, setImgFailed] = useState(false);
  const height = Math.max(10, Math.round(size * 0.72));

  return (
    <span
      title={info.nameAr}
      data-country-code={info.code}
      className={`inline-flex items-center gap-1 shrink-0 ${className}`}
    >
      {imgFailed ? (
        <span
          aria-label={info.nameAr}
          style={{ fontSize: Math.max(12, size - 2), lineHeight: 1 }}
        >
          {info.emoji}
        </span>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={info.flagUrl}
          alt={info.nameAr}
          width={size}
          height={height}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="rounded-[2px] object-cover shadow-xs border border-black/15"
          style={{ width: size, height }}
        />
      )}
      {showName && <span>{info.nameAr}</span>}
    </span>
  );
}
