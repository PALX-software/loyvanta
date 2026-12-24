"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRightIcon } from "../../components/portal/icons";
import { card, field, fieldLabel, focusRing, pageTitle, primaryButton, sectionTitle } from "../../components/portal/styles";
import { ApiError, apiFetch, SUPERADMIN_TOKEN_KEY } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";
import { count, Field, FormError, StatusBadge } from "../ui";
import { slugFromName } from "../../lib/slug";

interface PlazaSummary {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  status: string;
  counts: { stores: number; members: number; admins: number };
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export default function SuperAdminPlazasPage() {
  const plazas = useApiResource<PlazaSummary[]>("superadmin", "/superadmin/plazas");
  const [showForm, setShowForm] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className={pageTitle}>Plazas</h1>
          <p className="mt-1 text-body-lg text-lv-on-surface-variant">
            Cada plaza es independiente: sus socios, puntos, locatarios y campañas no se comparten con otras plazas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className={primaryButton}
        >
          {showForm ? "Cerrar formulario" : "Nueva plaza"}
        </button>
      </div>

      {showForm && <NewPlazaForm onCreated={() => { setShowForm(false); plazas.reload(); }} />}

      <div>
        {!plazas.data ? (
          <LoadingState resource={plazas} label="las plazas" />
        ) : plazas.data.length === 0 ? (
          <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>Todavía no hay plazas. Crea la primera.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {plazas.data.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/superadmin/plazas/detalle?id=${encodeURIComponent(p.id)}`}
                  className={`flex items-center justify-between gap-4 p-6 transition-colors duration-150 ease-state-change hover:bg-lv-surface-container-low ${card} ${focusRing}`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="font-display text-headline-sm text-lv-on-surface wrap-anywhere">{p.name}</p>
                      <p className="font-mono text-mono-md text-lv-on-surface-variant wrap-anywhere">{p.slug}</p>
                      <StatusBadge status={p.status} />
                    </div>
                    {p.city && <p className="mt-1 text-body-md text-lv-on-surface-variant wrap-anywhere">{p.city}</p>}
                    <p className="mt-1 text-body-sm text-lv-on-surface-variant">
                      {count(p.counts.stores, "locatario", "locatarios")} · {count(p.counts.members, "socio", "socios")} · {count(p.counts.admins, "cuenta", "cuentas")} de administración
                    </p>
                  </div>
                  <ChevronRightIcon className="h-5 w-5 shrink-0 text-lv-on-surface-variant" />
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
  const [error, setError] = useState<{ message: string; field: "slug" | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const effectiveSlug = slugTouched ? slug : slugFromName(name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!SLUG.test(effectiveSlug) || effectiveSlug.length < 3) {
      return setError({ message: "El identificador usa de 3 a 48 letras minúsculas, números y guiones (ej. plaza-centro).", field: "slug" });
    }
    setSaving(true);
    try {
      await apiFetch("/superadmin/plazas", SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ name, slug: effectiveSlug, ...(city ? { city } : {}), status }),
      });
      onCreated();
    } catch (err) {
      // 409: ya existe una plaza con ese identificador.
      setError({
        message: err instanceof Error ? err.message : "No pudimos crear la plaza.",
        field: err instanceof ApiError && err.status === 409 ? "slug" : null,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className={`grid gap-4 p-6 sm:grid-cols-2 ${card}`}>
      <h2 className={`sm:col-span-2 ${sectionTitle}`}>Nueva plaza</h2>
      <Field id="plaza-name" label="Nombre de la plaza" value={name} onChange={setName} required />
      <Field
        id="plaza-slug"
        label="Identificador"
        hint="Aparece en el inicio de sesión y en los enlaces."
        mono
        value={effectiveSlug}
        onChange={(v) => { setSlugTouched(true); setSlug(v); }}
        required
        errorId={error?.field === "slug" ? "new-plaza-error" : undefined}
      />
      <Field id="plaza-city" label="Ciudad" value={city} onChange={setCity} />
      <div>
        <label htmlFor="plaza-status" className={fieldLabel}>Estado inicial</label>
        <select
          id="plaza-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as "ACTIVE" | "DRAFT")}
          className={field}
        >
          <option value="DRAFT">En preparación (solo entra la administración)</option>
          <option value="ACTIVE">Activa (abierta a socios y locatarios)</option>
        </select>
      </div>
      <FormError id="new-plaza-error" message={error?.message ?? null} className="sm:col-span-2" />
      <div className="flex sm:col-span-2 sm:justify-end">
        <button type="submit" disabled={saving} className={`w-full sm:w-auto ${primaryButton}`}>
          {saving ? "Creando…" : "Crear plaza"}
        </button>
      </div>
    </form>
  );
}
