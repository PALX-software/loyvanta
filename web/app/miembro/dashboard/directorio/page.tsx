"use client";

import { useMemo, useState } from "react";
import { multiplierBadge } from "../../../lib/multiplier";
import { LoadingState, useMemberResource } from "../memberData";

interface Store {
  id: string;
  name: string;
  category: string;
  location: string | null;
  pointsPerUnit: number;
}

const GRADIENTS = [
  "linear-gradient(135deg,#0f172a,#1e293b)",
  "linear-gradient(135deg,#7c3aed,#312e81)",
  "linear-gradient(135deg,#b45309,#78350f)",
  "linear-gradient(135deg,#0369a1,#0c4a6e)",
  "linear-gradient(135deg,#334155,#0f172a)",
  "linear-gradient(135deg,#a16207,#422006)",
];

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

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <h1 className="text-3xl font-bold text-mp-navy">Directorio de comercios</h1>
      <p className="mt-2 max-w-xl text-sm text-mp-navy/60">
        Explora nuestra red de aliados. Gana puntos Loyvanta en tus compras y visitas, y canjéalos por recompensas.
      </p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[220px_1fr]">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-mp-navy/40">Categorías</p>
          <div className="mt-3 space-y-1">
            {categories.map((c) => (
              <button
                key={c.name}
                onClick={() => setCategory(c.name)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-semibold ${
                  category === c.name ? "bg-mp-navy text-white" : "text-mp-navy/70 hover:bg-black/5"
                }`}
              >
                {c.name}
                <span className={category === c.name ? "text-white/60" : "text-mp-navy/30"}>{c.count}</span>
              </button>
            ))}
          </div>

          <div className="mt-8 rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-xs font-bold tracking-wide text-mp-gold-dark">MÁS PUNTOS</p>
            <p className="mt-2 text-sm text-mp-navy/60">Los locales con la insignia «Gana» dan más puntos por cada peso de compra.</p>
          </div>
        </div>

        <div>
          {resource.data ? (
            <p className="mb-4 text-sm text-mp-navy/50">
              Mostrando <span className="font-bold text-mp-navy">{filtered.length}</span> de {stores.length} comercios
            </p>
          ) : (
            <div className="mb-4"><LoadingState resource={resource} label="los comercios" /></div>
          )}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((s, i) => (
              <div key={s.id} className="overflow-hidden rounded-2xl bg-white shadow-sm">
                <div className="relative flex h-32 items-center justify-center" style={{ background: GRADIENTS[i % GRADIENTS.length] }}>
                  {multiplierBadge(s.pointsPerUnit) && (
                    <span className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-mp-navy">
                      {multiplierBadge(s.pointsPerUnit)}
                    </span>
                  )}
                  <span className="text-2xl font-bold text-white/70">{s.name.charAt(0)}</span>
                </div>
                <div className="p-4">
                  <p className="font-bold text-mp-navy">{s.name}</p>
                  <p className="mt-0.5 text-xs text-mp-navy/50">{s.category}</p>
                  {s.location && (
                    <p className="mt-2 flex items-center gap-1 text-xs text-mp-navy/40">📍 {s.location}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
