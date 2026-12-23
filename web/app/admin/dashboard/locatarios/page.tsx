"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../../lib/api";
import { multiplierBadge } from "../../../lib/multiplier";
import { LoadingState } from "../../../lib/resource";

interface StoreRow {
  id: string;
  name: string;
  category: string;
  location: string | null;
  active: boolean;
  independent: boolean;
  pointsPerUnit: number;
  retailer: { id: string; name: string; email: string } | null;
}

const GRADIENTS = [
  "linear-gradient(135deg,#0f172a,#1e293b)",
  "linear-gradient(135deg,#7c3aed,#312e81)",
  "linear-gradient(135deg,#b45309,#78350f)",
  "linear-gradient(135deg,#0369a1,#0c4a6e)",
  "linear-gradient(135deg,#334155,#0f172a)",
  "linear-gradient(135deg,#a16207,#422006)",
];

const SORTS = [
  { key: "name", label: "Nombre (A-Z)" },
  { key: "multiplier", label: "Multiplicador" },
  { key: "status", label: "Estatus" },
] as const;

export default function LocatariosPage() {
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [category, setCategory] = useState("Todos");
  const [locations, setLocations] = useState<string[]>([]);
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("name");

  function load() {
    apiFetch<StoreRow[]>("/admin/stores", ADMIN_TOKEN_KEY)
      .then((rows) => {
        setStores(rows);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }

  function retry() {
    setLoading(true);
    setLoadFailed(false);
    load();
  }

  useEffect(load, []);

  async function toggleActive(store: StoreRow, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setActionError(null);
    try {
      await apiFetch(`/admin/stores/${store.id}`, ADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ active: !store.active }),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo actualizar el comercio.");
    }
    load();
  }

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stores) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    return [{ name: "Todos", count: stores.length }, ...[...counts.entries()].map(([name, count]) => ({ name, count }))];
  }, [stores]);

  const allLocations = useMemo(
    () => [...new Set(stores.map((s) => s.location).filter((l): l is string => !!l))],
    [stores]
  );

  function toggleLocation(loc: string) {
    setLocations((prev) => (prev.includes(loc) ? prev.filter((l) => l !== loc) : [...prev, loc]));
  }

  const filtered = stores
    .filter((s) => category === "Todos" || s.category === category)
    .filter((s) => locations.length === 0 || (s.location && locations.includes(s.location)))
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "multiplier") return b.pointsPerUnit - a.pointsPerUnit;
      return Number(b.active) - Number(a.active);
    });

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h1 className="text-3xl font-bold text-mp-navy">Directorio de Comercios</h1>
          <p className="mt-2 max-w-xl text-sm text-mp-navy/60">
            Administra la red de locatarios integrados al programa de la plaza.
          </p>
        </div>
        <Link
          href="/admin/dashboard/locatarios/nuevo"
          className="shrink-0 rounded-full bg-mp-navy px-5 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-mp-navy-light"
        >
          + REGISTRAR LOCATARIO
        </Link>
      </div>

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

          {allLocations.length > 0 && (
            <>
              <p className="mt-8 text-xs font-bold uppercase tracking-wide text-mp-navy/40">Ubicación</p>
              <div className="mt-3 space-y-2">
                {allLocations.map((loc) => (
                  <label key={loc} className="flex items-center gap-2 text-sm text-mp-navy/70">
                    <input type="checkbox" checked={locations.includes(loc)} onChange={() => toggleLocation(loc)} />
                    {loc}
                  </label>
                ))}
              </div>
            </>
          )}

          <div className="mt-8 rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-xs font-bold tracking-wide text-mp-gold-dark">LOYVANTA ELITE</p>
            <p className="mt-2 text-sm text-mp-navy/60">El multiplicador de cada comercio aplica a todos los socios. Los socios con Elite además ganan el doble de puntos en sus compras registradas.</p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <p className="text-sm text-mp-navy/50">
              Mostrando <span className="font-bold text-mp-navy">{filtered.length}</span> de {stores.length} comercios
            </p>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-semibold text-mp-navy"
            >
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>

          {actionError && <p role="alert" className="mt-4 text-xs font-semibold text-red-600">{actionError}</p>}
          {loading || loadFailed ? (
            <div className="mt-6"><LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="los comercios" /></div>
          ) : (
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((s, i) => (
                <div key={s.id} className="overflow-hidden rounded-2xl bg-white shadow-sm">
                  <div className="relative flex h-28 items-center justify-center" style={{ background: GRADIENTS[i % GRADIENTS.length] }}>
                    {multiplierBadge(s.pointsPerUnit) && (
                      <span className="absolute right-3 top-3 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-mp-navy">
                        {multiplierBadge(s.pointsPerUnit)}
                      </span>
                    )}
                    {!s.active && (
                      <span className="absolute left-3 top-3 rounded-full bg-red-500 px-2.5 py-1 text-[10px] font-bold text-white">
                        INACTIVO
                      </span>
                    )}
                    <span className="text-2xl font-bold text-white/70">{s.name.charAt(0)}</span>
                  </div>
                  <div className="p-4">
                    <p className="font-bold text-mp-navy">{s.name}</p>
                    <p className="mt-0.5 text-xs text-mp-navy/50">
                      {s.category}
                      {s.location ? ` · ${s.location}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-mp-navy/40">{s.retailer ? `Locatario: ${s.retailer.name}` : "Sin locatario asignado"}</p>
                    <button
                      onClick={(e) => toggleActive(s, e)}
                      className="mt-3 w-full rounded-lg border border-black/10 py-1.5 text-[11px] font-bold tracking-wide text-mp-navy hover:bg-black/5"
                    >
                      {s.active ? "DESACTIVAR" : "ACTIVAR"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
