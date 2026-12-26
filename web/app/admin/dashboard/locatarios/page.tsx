"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import Credentials from "../../../components/portal/Credentials";
import { PinIcon } from "../../../components/portal/icons";
import LocationField from "../../../components/portal/LocationField";
import PageHeader from "../../../components/portal/PageHeader";
import { amberPill, card, errorPill, field, fieldLabel, focusRing, outlineButton, page, primaryButton, sectionTitle } from "../../../components/portal/styles";
import { ADMIN_TOKEN_KEY, apiFetch, errorText } from "../../../lib/api";
import { formatCoordinates, parseCoordinates } from "../../../lib/coordinates";
import { multiplierBadge } from "../../../lib/multiplier";
import { LoadingState } from "../../../lib/resource";
import StoreAccess, { type IssuedAccess } from "./StoreAccess";

interface StoreRow {
  id: string;
  name: string;
  category: string;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
  independent: boolean;
  pointsPerUnit: number;
  retailer: { id: string; name: string; email: string } | null;
}

const SORTS = [
  { key: "name", label: "Nombre (A-Z)" },
  { key: "multiplier", label: "Multiplicador" },
  { key: "status", label: "Estatus" },
] as const;

/** «Nivel 1 - L204» → «Nivel 1»: el alta guarda juntos el nivel y el local. Un local sin nivel («L204») no cuenta como nivel. */
function floorOf(location: string | null) {
  if (!location) return null;
  const [first, unit] = location.split(" - ");
  const isUnit = unit === undefined && /^(l|local)[\s.-]*\d/i.test(first);
  return isUnit ? null : first.trim() || null;
}

export default function LocatariosPage() {
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [category, setCategory] = useState("Todos");
  const [floors, setFloors] = useState<string[]>([]);
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("name");

  const [editing, setEditing] = useState<{ id: string; coordinates: string; error: string | null; saving: boolean } | null>(null);

  const [issued, setIssued] = useState<IssuedAccess[]>([]);

  function showIssued(access: IssuedAccess) {
    flushSync(() => setIssued((prev) => [access, ...prev.filter((i) => i.storeId !== access.storeId)]));
    document.getElementById(`credenciales-${access.storeId}`)?.focus();
  }

  function closeIssued(access: IssuedAccess) {
    flushSync(() => setIssued((prev) => prev.filter((i) => i.storeId !== access.storeId)));
    (document.getElementById(`acceso-${access.storeId}`) ?? document.getElementById("lista-locatarios"))?.focus();
  }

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

  async function toggleActive(store: StoreRow) {
    setActionError(null);
    try {
      const { renewalsNotStopped } = await apiFetch<{ renewalsNotStopped?: number }>(`/admin/stores/${store.id}`, ADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ active: !store.active }),
      });
      if (renewalsNotStopped) {
        setActionError(`${store.name} quedó inactivo, pero no pudimos detener la renovación de su plan. Actívalo y vuelve a desactivarlo para intentarlo de nuevo.`);
      }
    } catch (err) {
      setActionError(errorText(err));
    }
    load();
  }

  function editLocation(store: StoreRow) {
    const { latitude, longitude } = store;
    setEditing({ id: store.id, coordinates: latitude !== null && longitude !== null ? formatCoordinates({ latitude, longitude }) : "", error: null, saving: false });
  }

  function closeLocation(id: string) {
    // El formulario desaparece: el foco vuelve al botón que lo abre, ya montado.
    flushSync(() => setEditing(null));
    document.getElementById(`ubicacion-${id}`)?.focus();
  }

  async function saveLocation(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const position = parseCoordinates(editing.coordinates);
    if (!position) return setEditing({ ...editing, error: "Escribe las coordenadas como «19.041400, -98.206300»." });
    setEditing({ ...editing, error: null, saving: true });
    try {
      await apiFetch(`/admin/stores/${editing.id}`, ADMIN_TOKEN_KEY, { method: "PATCH", body: JSON.stringify(position) });
      closeLocation(editing.id);
      load();
    } catch (err) {
      setEditing({ ...editing, saving: false, error: errorText(err) });
    }
  }

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stores) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    return [{ name: "Todos", count: stores.length }, ...[...counts.entries()].map(([name, count]) => ({ name, count }))];
  }, [stores]);

  const allFloors = useMemo(
    () => [...new Set(stores.map((s) => floorOf(s.location)).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, "es", { numeric: true })),
    [stores]
  );

  function toggleFloor(floor: string) {
    setFloors((prev) => (prev.includes(floor) ? prev.filter((f) => f !== floor) : [...prev, floor]));
  }

  const filtered = stores
    .filter((s) => category === "Todos" || s.category === category)
    .filter((s) => floors.length === 0 || floors.includes(floorOf(s.location) ?? ""))
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "multiplier") return b.pointsPerUnit - a.pointsPerUnit;
      return Number(b.active) - Number(a.active);
    });

  return (
    <div className={page}>
      <PageHeader
        title="Locatarios"
        description="Administra los locatarios integrados al programa de la plaza."
        action={<Link href="/admin/dashboard/locatarios/nuevo" className={primaryButton}>Registrar locatario</Link>}
      />

      {issued.map((i) => (
        <section key={i.storeId} id={`credenciales-${i.storeId}`} tabIndex={-1} aria-labelledby={`credenciales-titulo-${i.storeId}`} className={`flex max-w-2xl flex-col gap-4 p-6 outline-none ${card}`}>
          <h2 id={`credenciales-titulo-${i.storeId}`} className={`wrap-anywhere ${sectionTitle}`}>Acceso de {i.store}</h2>
          <Credentials email={i.email} password={i.password} />
          <button type="button" onClick={() => closeIssued(i)} className={`self-start ${primaryButton}`}>Ya las entregué</button>
        </section>
      ))}

      <div className="grid items-start gap-6 lg:grid-cols-[260px_1fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="categorias" className={`flex flex-col gap-2 p-4 ${card}`}>
            <h2 id="categorias" className={`px-3 ${fieldLabel}`}>Categorías</h2>
            <div className="flex gap-1 overflow-x-auto lg:flex-col">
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
          </section>

          {allFloors.length > 0 && (
            <fieldset className={`p-4 ${card}`}>
              <legend className="sr-only">Ubicación</legend>
              <p aria-hidden className={`px-3 ${fieldLabel}`}>Ubicación</p>
              <div className="mt-2 flex flex-wrap gap-x-4 lg:flex-col">
                {allFloors.map((floor) => (
                  <label key={floor} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-body-md text-lv-on-surface">
                    <input
                      type="checkbox"
                      checked={floors.includes(floor)}
                      onChange={() => toggleFloor(floor)}
                      className={`h-5 w-5 accent-lv-primary ${focusRing}`}
                    />
                    {floor}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <p className="px-1 text-body-md text-lv-on-surface-variant">El multiplicador de puntos de cada locatario aplica a todos los socios.</p>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <p id="lista-locatarios" tabIndex={-1} role="status" className="text-body-md text-lv-on-surface-variant outline-none">
              {!loading && !loadFailed && `Mostrando ${filtered.length} de ${stores.length} locatarios`}
            </p>
            <label className={`w-full sm:w-56 ${fieldLabel}`}>
              Ordenar por
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className={field}>
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </label>
          </div>

          {actionError && <p role="alert" className="text-body-md text-lv-error">{actionError}</p>}
          {loading || loadFailed ? (
            <LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="los locatarios" />
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              {filtered.map((s) => (
                <article key={s.id} className={`flex flex-col gap-4 p-5 ${card}`}>
                  <div className="flex items-start gap-4">
                    <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-md bg-lv-surface-variant font-display text-headline-sm text-lv-primary">
                      {s.name.charAt(0)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-headline-sm text-lv-on-surface wrap-anywhere">{s.name}</h2>
                      <p className="text-body-md text-lv-on-surface-variant">{s.category}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      {!s.active && <span className={errorPill}>Inactivo</span>}
                      {multiplierBadge(s.pointsPerUnit) && (
                        <span className={amberPill}>{multiplierBadge(s.pointsPerUnit)}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 text-body-md text-lv-on-surface-variant">
                    {s.location && (
                      <p className="flex items-center gap-2"><PinIcon className="h-4 w-4 shrink-0" />{s.location}</p>
                    )}
                    {s.retailer && <p className="wrap-anywhere">Locatario: {s.retailer.name}</p>}
                    <p>{s.latitude === null ? "Sin coordenadas: los socios no pueden hacer check-in aquí." : s.active ? "Check-in disponible para los socios." : "Con coordenadas. El check-in no está disponible mientras el local esté inactivo."}</p>
                  </div>
                  <StoreAccess store={s} onChanged={load} onIssued={showIssued} onUnconfirmed={setActionError} />
                  {editing?.id === s.id && (
                    <form onSubmit={saveLocation} aria-label={`Ubicación de ${s.name}`} className="flex flex-col gap-3 border-t border-lv-outline-variant pt-4">
                      <LocationField value={editing.coordinates} onChange={(coordinates) => setEditing((prev) => prev?.id === s.id ? { ...prev, coordinates } : prev)} />
                      {editing.error && <p role="alert" className="text-body-md text-lv-error">{editing.error}</p>}
                      <div className="flex flex-wrap gap-3">
                        <button type="submit" disabled={editing.saving} className={primaryButton}>{editing.saving ? "Guardando…" : "Guardar ubicación"}</button>
                        <button type="button" disabled={editing.saving} onClick={() => closeLocation(s.id)} className={outlineButton}>Cancelar</button>
                      </div>
                    </form>
                  )}
                  <div className="mt-auto flex flex-wrap justify-end gap-3">
                  {editing?.id !== s.id && (
                    <button id={`ubicacion-${s.id}`} type="button" disabled={editing?.saving} onClick={() => editLocation(s)} aria-label={`${s.latitude === null ? "Agregar" : "Cambiar"} ubicación de ${s.name}`} className={outlineButton}>
                      {s.latitude === null ? "Agregar ubicación" : "Cambiar ubicación"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleActive(s)}
                    aria-label={`${s.active ? "Desactivar" : "Activar"} ${s.name}`}
                    className={s.active ? outlineButton : primaryButton}
                  >
                    {s.active ? "Desactivar" : "Activar"}
                  </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
