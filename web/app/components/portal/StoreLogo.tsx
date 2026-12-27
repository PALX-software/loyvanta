"use client";

import { useState } from "react";
import { fileUrl } from "../../lib/api";

const sizes = {
  md: "h-12 w-12 text-headline-sm",
  lg: "h-16 w-16 text-headline-md",
};

/** Logotipo del local, o su inicial si no tiene uno o no se pudo cargar. */
export default function StoreLogo({ name, logoUrl, size = "lg" }: { name: string; logoUrl: string | null; size?: keyof typeof sizes }) {
  const src = fileUrl(logoUrl);
  const [failed, setFailed] = useState<string | null>(null);
  return src && failed !== src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} className={`${sizes[size]} shrink-0 rounded-lv-md bg-lv-surface-container-low object-cover`} />
  ) : (
    <span aria-hidden className={`${sizes[size]} flex shrink-0 items-center justify-center rounded-lv-md bg-lv-surface-variant font-display text-lv-primary`}>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
