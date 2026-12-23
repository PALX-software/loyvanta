"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { apiFetch, SUPERADMIN_TOKEN_KEY } from "../../../lib/api";
import { LoadingState, useApiResource } from "../../../lib/resource";
import { Field, StatusBadge, TemporaryPassword } from "../../ui";

interface Account {
  id: string;
  name: string;
  email: string;
  mustChangePassword: boolean;
}

interface PlazaDetail {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  status: string;
  counts: { stores: number; members: number; admins: number };
  admins: Account[];
  stores: { id: string; name: string; category: string; location: string | null; active: boolean; retailer: Account | null }[];
}

interface Issued {
  who: string;
  email: string;
  password: string;
}

function subscribe() {
  return () => {};
}

/** Id de la plaza en `?id=` (la exportación estática no admite rutas dinámicas). */
function usePlazaId() {
  return useSyncExternalStore(subscribe, () => new URLSearchParams(window.location.search).get("id") ?? "", () => "");
}

export default function SuperAdminPlazaDetailPage() {
  const id = usePlazaId();
  if (!id) return <p className="text-sm text-mp-navy/60">Cargando…</p>;
  return <PlazaDetailView id={id} />;
}

function PlazaDetailView({ id }: { id: string }) {
  const plaza = useApiResource<PlazaDetail>("superadmin", `/superadmin/plazas/${encodeURIComponent(id)}`);
  const [issued, setIssued] = useState<Issued | null>(null);
  const p = plaza.data;

  if (!p) {
    return (
      <div className="space-y-4">
        <Link href="/superadmin/plazas" className="text-xs font-bold text-mp-navy/60">← Plazas</Link>
        {plaza.error?.status === 404 ? (
          <p role="alert" className="text-sm text-mp-navy">Esta plaza no existe.</p>
        ) : (
          <LoadingState resource={plaza} label="la plaza" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <Link href="/superadmin/plazas" className="text-xs font-bold text-mp-navy/60">← Plazas</Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-mp-navy">{p.name}</h1>
            <p className="text-sm text-mp-navy/50">{p.slug}{p.city ? ` · ${p.city}` : ""}</p>
            <p className="mt-2 text-xs text-mp-navy/60">
              {p.counts.members} socios · {p.counts.stores} locatarios. Los datos personales de los socios no se muestran aquí.
            </p>
          </div>
          <StatusBadge status={p.status} />
        </div>
      </div>

      {issued && <TemporaryPassword {...issued} onClose={() => setIssued(null)} />}

      <PlazaSettings plaza={p} onSaved={plaza.reload} />

      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-mp-navy">Administración de la plaza</h2>
        {p.admins.length === 0 ? (
          <p className="mt-2 text-sm text-mp-navy/60">Sin cuentas todavía.</p>
        ) : (
          <ul className="mt-3 divide-y divide-black/5 text-sm">
            {p.admins.map((a) => (
              <li key={a.id} className="flex items-center justify-between py-2">
                <span className="text-mp-navy">{a.name} <span className="text-mp-navy/50">· {a.email}</span></span>
                {a.mustChangePassword && <span className="text-[11px] font-semibold text-mp-gold-dark">Contraseña temporal sin cambiar</span>}
              </li>
            ))}
          </ul>
        )}
        <NewAdminForm
          plazaId={p.id}
          onCreated={(issuedNow) => { setIssued(issuedNow); plaza.reload(); }}
        />
      </section>

      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-mp-navy">Locatarios</h2>
        {p.stores.length === 0 ? (
          <p className="mt-2 text-sm text-mp-navy/60">Sin locatarios todavía.</p>
        ) : (
          <ul className="mt-3 divide-y divide-black/5 text-sm">
            {p.stores.map((s) => (
              <StoreRow key={s.id} plazaId={p.id} store={s} onChanged={plaza.reload} />
            ))}
          </ul>
        )}
        <NewStoreForm
          plazaId={p.id}
          onCreated={(issuedNow) => { setIssued(issuedNow); plaza.reload(); }}
        />
      </section>
    </div>
  );
}

function PlazaSettings({ plaza, onSaved }: { plaza: PlazaDetail; onSaved: () => void }) {
  const [name, setName] = useState(plaza.name);
  const [city, setCity] = useState(plaza.city ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function patch(body: object) {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/superadmin/plazas/${encodeURIComponent(plaza.id)}`, SUPERADMIN_TOKEN_KEY, { method: "PATCH", body: JSON.stringify(body) });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos guardar los cambios.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-mp-navy">Datos y estado</h2>
      <form
        onSubmit={(e) => { e.preventDefault(); patch({ name, city }); }}
        className="mt-3 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      >
        <Field id="edit-name" label="Nombre" value={name} onChange={setName} required />
        <Field id="edit-city" label="Ciudad" value={city} onChange={setCity} />
        <button type="submit" disabled={busy} className="rounded-lg bg-mp-navy px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60">
          Guardar
        </button>
      </form>
      <div className="mt-5 flex flex-wrap gap-3">
        {plaza.status !== "ACTIVE" && (
          <button type="button" disabled={busy} onClick={() => patch({ status: "ACTIVE" })} className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-60">
            Activar plaza
          </button>
        )}
        {plaza.status !== "SUSPENDED" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`¿Suspender ${plaza.name}? Nadie de esta plaza podrá entrar hasta que la reactives.`)) patch({ status: "SUSPENDED" });
            }}
            className="rounded-lg bg-red-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            Suspender plaza
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{error}</p>}
    </section>
  );
}

function StoreRow({ plazaId, store, onChanged }: { plazaId: string; store: PlazaDetail["stores"][number]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/superadmin/plazas/${encodeURIComponent(plazaId)}/stores/${encodeURIComponent(store.id)}`, SUPERADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ active: !store.active }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos cambiar el locatario.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-2">
      <span className="text-mp-navy">
        <span className="font-semibold">{store.name}</span>
        <span className="text-mp-navy/50"> · {store.category}{store.retailer ? ` · ${store.retailer.email}` : ""}</span>
        {!store.active && <span className="ml-2 text-[11px] font-semibold text-red-700">Inactivo</span>}
      </span>
      <button type="button" disabled={busy} onClick={toggle} className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-bold text-mp-navy disabled:opacity-60">
        {store.active ? `Desactivar ${store.name}` : `Activar ${store.name}`}
      </button>
      {error && <p role="alert" className="w-full text-xs text-red-600">{error}</p>}
    </li>
  );
}

function NewAdminForm({ plazaId, onCreated }: { plazaId: string; onCreated: (issued: Issued) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const result = await apiFetch<{ admin: Account; temporaryPassword: string }>(
        `/superadmin/plazas/${encodeURIComponent(plazaId)}/admins`, SUPERADMIN_TOKEN_KEY,
        { method: "POST", body: JSON.stringify({ name, email }) },
      );
      setName("");
      setEmail("");
      onCreated({ who: result.admin.name, email: result.admin.email, password: result.temporaryPassword });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos crear la cuenta.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 grid gap-4 border-t border-black/5 pt-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <Field id="admin-name" label="Nombre de quien administra" value={name} onChange={setName} required />
      <Field id="admin-email" label="Correo de quien administra" type="email" value={email} onChange={setEmail} required />
      <button type="submit" disabled={saving} className="rounded-lg bg-mp-navy px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60">
        {saving ? "Creando..." : "Crear cuenta de administración"}
      </button>
      {error && <p role="alert" className="text-xs font-semibold text-red-600 sm:col-span-3">{error}</p>}
    </form>
  );
}

function NewStoreForm({ plazaId, onCreated }: { plazaId: string; onCreated: (issued: Issued) => void }) {
  const [form, setForm] = useState({ name: "", category: "", location: "", retailerName: "", retailerEmail: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const result = await apiFetch<{ retailer: Account; temporaryPassword: string }>(
        `/superadmin/plazas/${encodeURIComponent(plazaId)}/stores`, SUPERADMIN_TOKEN_KEY,
        {
          method: "POST",
          body: JSON.stringify({
            name: form.name,
            category: form.category,
            ...(form.location ? { location: form.location } : {}),
            retailer: { name: form.retailerName, email: form.retailerEmail },
          }),
        },
      );
      setForm({ name: "", category: "", location: "", retailerName: "", retailerEmail: "" });
      onCreated({ who: `${result.retailer.name} (${form.name})`, email: result.retailer.email, password: result.temporaryPassword });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos crear el locatario.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 grid gap-4 border-t border-black/5 pt-5 sm:grid-cols-3">
      <Field id="store-name" label="Nombre del local" value={form.name} onChange={set("name")} required />
      <Field id="store-category" label="Categoría" value={form.category} onChange={set("category")} required />
      <Field id="store-location" label="Ubicación en la plaza" value={form.location} onChange={set("location")} />
      <Field id="retailer-name" label="Nombre del responsable" value={form.retailerName} onChange={set("retailerName")} required />
      <Field id="retailer-email" label="Correo del responsable" type="email" value={form.retailerEmail} onChange={set("retailerEmail")} required />
      <div className="flex items-end">
        <button type="submit" disabled={saving} className="w-full rounded-lg bg-mp-navy px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60">
          {saving ? "Creando..." : "Crear locatario"}
        </button>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-red-600 sm:col-span-3">{error}</p>}
    </form>
  );
}
