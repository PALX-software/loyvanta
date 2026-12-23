"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch, SUPERADMIN_TOKEN_KEY } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";
import { Field, StatusBadge } from "../ui";

interface PlazaSummary {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  status: string;
  counts: { stores: number; members: number; admins: number };
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Propone un identificador a partir del nombre: minúsculas, sin acentos y con guiones. */
function slugFromName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export default function SuperAdminPlazasPage() {
  const plazas = useApiResource<PlazaSummary[]>("superadmin", "/superadmin/plazas");
  const [showForm, setShowForm] = useState(false);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-mp-navy">Plazas</h1>
          <p className="mt-1 text-sm text-mp-navy/60">
            Cada plaza es independiente: sus socios, puntos, locatarios y campañas no se comparten con otras plazas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="rounded-lg bg-mp-navy px-5 py-2.5 text-xs font-bold text-white hover:bg-mp-navy-light"
        >
          {showForm ? "Cerrar formulario" : "Nueva plaza"}
        </button>
      </div>

      {showForm && <NewPlazaForm onCreated={() => { setShowForm(false); plazas.reload(); }} />}

      <div className="mt-6">
        {!plazas.data ? (
          <LoadingState resource={plazas} label="las plazas" />
        ) : plazas.data.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-sm text-mp-navy/60 shadow-sm">Todavía no hay plazas. Crea la primera.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {plazas.data.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/superadmin/plazas/detalle?id=${encodeURIComponent(p.id)}`}
                  className="block rounded-2xl bg-white p-5 shadow-sm transition hover:shadow-md"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-mp-navy">{p.name}</p>
                      <p className="text-xs text-mp-navy/50">{p.slug}{p.city ? ` · ${p.city}` : ""}</p>
                    </div>
                    <StatusBadge status={p.status} />
                  </div>
                  <p className="mt-4 text-xs text-mp-navy/60">
                    {p.counts.stores} locatarios · {p.counts.members} socios · {p.counts.admins} cuentas de administración
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function NewPlazaForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [city, setCity] = useState("");
  const [status, setStatus] = useState<"ACTIVE" | "DRAFT">("DRAFT");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const effectiveSlug = slugTouched ? slug : slugFromName(name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!SLUG.test(effectiveSlug) || effectiveSlug.length < 3) {
      return setError("El identificador usa de 3 a 48 letras minúsculas, números y guiones (ej. plaza-centro).");
    }
    setSaving(true);
    try {
      await apiFetch("/superadmin/plazas", SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ name, slug: effectiveSlug, ...(city ? { city } : {}), status }),
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos crear la plaza.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 grid gap-4 rounded-2xl bg-white p-6 shadow-sm sm:grid-cols-2">
      <Field id="plaza-name" label="Nombre de la plaza" value={name} onChange={setName} required />
      <Field
        id="plaza-slug"
        label="Identificador (aparece en el inicio de sesión y en los enlaces)"
        value={effectiveSlug}
        onChange={(v) => { setSlugTouched(true); setSlug(v); }}
        required
      />
      <Field id="plaza-city" label="Ciudad" value={city} onChange={setCity} />
      <div>
        <label htmlFor="plaza-status" className="text-xs font-semibold text-mp-navy/70">Estado inicial</label>
        <select
          id="plaza-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as "ACTIVE" | "DRAFT")}
          className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3.5 py-2.5 text-sm"
        >
          <option value="DRAFT">En preparación (solo entra la administración)</option>
          <option value="ACTIVE">Activa (abierta a socios y locatarios)</option>
        </select>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-red-600 sm:col-span-2">{error}</p>}
      <div className="sm:col-span-2">
        <button type="submit" disabled={saving} className="rounded-lg bg-mp-navy px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60">
          {saving ? "Creando..." : "Crear plaza"}
        </button>
      </div>
    </form>
  );
}
