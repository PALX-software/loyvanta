"use client";

import { useMemo, useState } from "react";
import { PinIcon } from "../../../components/portal/icons";
import { amberPill, card, focusRing, page, pageTitle } from "../../../components/portal/styles";
import { multiplierBadge } from "../../../lib/multiplier";
import { LoadingState, useMemberResource } from "../memberData";

interface Store {
  id: string;
  name: string;
  category: string;
  location: string | null;
  pointsPerUnit: number;
}

export default function MemberDirectoryPage() {
  const resource = useMemberResource<Store[]>("/stores");
  const stores = useMemo(() => resource.data ?? [], [resource.data]);
  const [category, setCategory] = useState("Todos");

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stores) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    return [{ name: "Todos", count: stores.length }, ...[...counts.entries()].map(([name, count]) => ({ name, count }))];
  }, [stores]);

  const filtered = category === "Todos" ? stores : stores.filter((s) => s.category === category);
  const hasBadges = stores.some((s) => multiplierBadge(s.pointsPerUnit));

  return (
    <div className={page}>
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>Directorio de comercios</h1>
        <p className="text-body-lg text-lv-on-surface-variant">Explora los comercios participantes de tu plaza.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <div role="group" aria-label="Filtrar por categoría" className={`flex gap-1 overflow-x-auto p-3 lg:flex-col ${card}`}>
            {categories.map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => setCategory(c.name)}
                aria-pressed={category === c.name}
                className={`flex min-h-11 shrink-0 items-center justify-between gap-3 rounded-lv-sm px-3 text-left text-label-lg transition-colors duration-150 ease-state-change ${focusRing} ${
                  category === c.name ? "bg-lv-surface-variant text-lv-primary" : "text-lv-on-surface-variant hover:bg-lv-surface-container-low"
                }`}
              >
                {c.name}
                <span className="tabular-nums">{c.count}</span>
              </button>
            ))}
          </div>
          {hasBadges && (
            <p className="px-1 text-body-md text-lv-on-surface-variant">
              Los locales con la insignia «Gana» dan más puntos por cada peso de compra.
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {resource.data ? (
            <p role="status" className="text-body-md text-lv-on-surface-variant">
              Mostrando {filtered.length} de {stores.length} comercios
            </p>
          ) : (
            <LoadingState resource={resource} label="los comercios" />
          )}
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-6 xl:grid-cols-3">
            {filtered.map((s) => (
              <article key={s.id} className={`flex flex-col gap-3 p-4 sm:gap-4 sm:p-6 ${card}`}>
                <div className="flex items-start justify-between gap-2">
                  <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-md bg-lv-surface-variant font-display text-headline-sm text-lv-primary">
                    {s.name.charAt(0)}
                  </span>
                  {multiplierBadge(s.pointsPerUnit) && (
                    <span className={amberPill}>{multiplierBadge(s.pointsPerUnit)}</span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-headline-sm text-lv-on-surface">{s.name}</h2>
                  <p className="text-body-md text-lv-on-surface-variant">{s.category}</p>
                </div>
                {s.location && (
                  <p className="mt-auto flex items-center gap-2 border-t border-lv-outline-variant pt-3 text-body-md sm:pt-4 text-lv-on-surface-variant">
                    <PinIcon className="h-4 w-4 shrink-0" />
                    {s.location}
                  </p>
                )}
              </article>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
