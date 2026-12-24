"use client";

import { outlinePill } from "../../components/portal/styles";
import { fileUrl } from "../../lib/api";

/** Logotipo del comercio, o su inicial mientras no suba uno. */
export function StoreLogo({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const src = logoUrl ? fileUrl(logoUrl) : null;
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="h-16 w-16 shrink-0 rounded-lv-md object-cover" />
  ) : (
    <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lv-md bg-lv-surface-variant font-display text-headline-md text-lv-primary">
      {name.charAt(0)}
    </span>
  );
}

/** Marca del comercio: logotipo, nombre, lema y servicios destacados. */
export default function StoreCard({ name, logoUrl, tagline, perks }: { name: string; logoUrl: string | null; tagline: string | null; perks: string[] }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <StoreLogo name={name} logoUrl={logoUrl} />
        <div className="min-w-0">
          <p className="font-display text-headline-sm text-lv-on-surface wrap-anywhere">{name}</p>
          {tagline && <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{tagline}</p>}
        </div>
      </div>
      {perks.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {perks.map((perk, i) => <li key={`${perk}-${i}`} className={outlinePill}>{perk}</li>)}
        </ul>
      )}
    </div>
  );
}
