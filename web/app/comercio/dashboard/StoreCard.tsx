"use client";

import StoreLogo from "../../components/portal/StoreLogo";
import { outlinePill } from "../../components/portal/styles";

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
          {perks.map((perk, i) => <li key={`${perk}-${i}`} className={`max-w-full wrap-anywhere ${outlinePill}`}>{perk}</li>)}
        </ul>
      )}
    </div>
  );
}
