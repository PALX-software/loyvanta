"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ArrowLeftIcon } from "../../../components/portal/icons";
import { amberPill, card, dangerButton, greenPill, outlineButton, outlinePill, pageTitle, primaryButton, sectionTitle, textLink } from "../../../components/portal/styles";
import { ApiError, apiFetch, SUPERADMIN_TOKEN_KEY } from "../../../lib/api";
import { LoadingState, useApiResource } from "../../../lib/resource";
import { count, Field, FormError, StatusBadge, TemporaryPassword } from "../../ui";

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

let issuedSeq = 0;

/** Pregunta antes de generar una contraseña temporal nueva y la pide a la API. */
async function resetPassword(path: string, who: string, onIssued: (issued: Issued) => void) {
  if (!window.confirm(`¿Generar una contraseña temporal nueva para ${who}? La actual dejará de servir, se cerrarán sus sesiones y deberá cambiarla al entrar.`)) {
    return;
  }
  const result = await apiFetch<{ temporaryPassword: string; admin?: Account; retailer?: Account }>(path, SUPERADMIN_TOKEN_KEY, { method: "POST" });
  const account = result.admin ?? result.retailer;
  onIssued({ who, email: account?.email ?? "", password: result.temporaryPassword });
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
  if (!id) return <p role="status" className="text-body-md text-lv-on-surface-variant">Cargando…</p>;
  return <PlazaDetailView key={id} id={id} />;
}

function BackLink() {
  return (
    <Link href="/superadmin/plazas" className={`gap-1 ${textLink}`}>
      <ArrowLeftIcon className="h-4 w-4" />
      Plazas
    </Link>
  );
}

function PlazaDetailView({ id }: { id: string }) {
  const plaza = useApiResource<PlazaDetail>("superadmin", `/superadmin/plazas/${encodeURIComponent(id)}`);
  // Cada contraseña temporal emitida en esta sesión queda en la lista hasta descartarla, para
  // que crear o restablecer otra cuenta no borre una que aún no se entrega.
  const [issued, setIssued] = useState<(Issued & { id: string })[]>([]);
  // Región viva fija: anuncia cada contraseña emitida sin leerla.
  const [announcement, setAnnouncement] = useState("");
  const addIssued = (item: Issued) => {
    setIssued((list) => [...list, { ...item, id: String(++issuedSeq) }]);
    setAnnouncement(`Contraseña temporal de ${item.who} lista para entregar`);
    plaza.reload();
  };
  // Mientras se recarga se conserva lo último que llegó: así no se pierden el foco, el anuncio
  // ni lo escrito en otros formularios.
  const [latest, setLatest] = useState<PlazaDetail | null>(null);
  if (plaza.data && plaza.data !== latest) setLatest(plaza.data);
  const p = plaza.error?.status === 404 ? null : plaza.data ?? latest;

  if (!p) {
    return (
      <div className="space-y-4">
        <BackLink />
        {plaza.error?.status === 404 ? (
          <p role="alert" className="text-body-md text-lv-on-surface">Esta plaza no existe.</p>
        ) : (
          <LoadingState resource={plaza} label="la plaza" />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      <div>
        <BackLink />
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className={`wrap-anywhere ${pageTitle}`}>{p.name}</h1>
          <p className="font-mono text-mono-md text-lv-on-surface-variant wrap-anywhere">{p.slug}</p>
          <StatusBadge status={p.status} />
        </div>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">
          {count(p.counts.members, "socio", "socios")} · {count(p.counts.stores, "locatario", "locatarios")}. Los datos personales de los socios no se muestran aquí.
        </p>
      </div>

      {issued.length > 0 && (
        <div className="flex flex-col gap-4">
          {issued.map((item) => (
            <TemporaryPassword key={item.id} {...item} onClose={() => setIssued((list) => list.filter((i) => i.id !== item.id))} />
          ))}
        </div>
      )}

      {plaza.failed && <LoadingState resource={plaza} label="los cambios más recientes" />}

      <PlazaSettings plaza={p} onSaved={plaza.reload} />

      <section className={`p-6 ${card}`}>
        <h2 className={sectionTitle}>Administración de la plaza</h2>
        {p.admins.length === 0 ? (
          <p className="mt-2 text-body-md text-lv-on-surface-variant">Sin cuentas todavía.</p>
        ) : (
          <ul className="mt-2 divide-y divide-lv-outline-variant">
            {p.admins.map((a) => (
              <AdminRow key={a.id} plazaId={p.id} admin={a} onIssued={addIssued} />
            ))}
          </ul>
        )}
        <NewAdminForm plazaId={p.id} onCreated={addIssued} />
      </section>

      <section className={`p-6 ${card}`}>
        <h2 className={sectionTitle}>Locatarios</h2>
        {p.stores.length === 0 ? (
          <p className="mt-2 text-body-md text-lv-on-surface-variant">Sin locatarios todavía.</p>
        ) : (
          <ul className="mt-2 divide-y divide-lv-outline-variant">
            {p.stores.map((s) => (
              <StoreRow key={s.id} plazaId={p.id} store={s} onChanged={plaza.reload} onIssued={addIssued} />
            ))}
          </ul>
        )}
        <NewStoreForm plazaId={p.id} onCreated={addIssued} />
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
      const { renewalsNotStopped } = await apiFetch<{ renewalsNotStopped?: number }>(`/superadmin/plazas/${encodeURIComponent(plaza.id)}`, SUPERADMIN_TOKEN_KEY, { method: "PATCH", body: JSON.stringify(body) });
      onSaved();
      if (renewalsNotStopped) {
        setError(`La plaza cambió de estado, pero no pudimos detener la renovación de ${count(renewalsNotStopped, "suscripción", "suscripciones")} de Loyvanta Elite. Cancélalas en Mercado Pago.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos guardar los cambios.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`p-6 ${card}`}>
      <h2 className={sectionTitle}>Datos y estado</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = { name: name.trim(), city: city.trim() };
          setName(clean.name);
          setCity(clean.city);
          patch(clean);
        }}
        className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      >
        <Field id="edit-name" label="Nombre" value={name} onChange={setName} required errorId={error ? "settings-error" : undefined} />
        <Field id="edit-city" label="Ciudad" value={city} onChange={setCity} errorId={error ? "settings-error" : undefined} />
        <button type="submit" disabled={busy} className={primaryButton}>
          Guardar
        </button>
      </form>
      <div className="mt-6 flex flex-wrap gap-3 border-t border-lv-outline-variant pt-6">
        {plaza.status !== "ACTIVE" && (
          <button type="button" disabled={busy} onClick={() => patch({ status: "ACTIVE" })} className={outlineButton}>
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
            className={dangerButton}
          >
            Suspender plaza
          </button>
        )}
      </div>
      <FormError id="settings-error" message={error} className="mt-3" />
    </section>
  );
}

function AdminRow({ plazaId, admin, onIssued }: { plazaId: string; admin: Account; onIssued: (issued: Issued) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await resetPassword(
        `/superadmin/plazas/${encodeURIComponent(plazaId)}/admins/${encodeURIComponent(admin.id)}/temporary-password`,
        admin.name,
        onIssued,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos generar la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-title-sm text-lv-on-surface wrap-anywhere">
          {admin.name}
          {admin.mustChangePassword && <span className={amberPill}>Contraseña temporal sin cambiar</span>}
        </p>
        <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{admin.email}</p>
      </div>
      <button type="button" disabled={busy} onClick={reset} className={outlineButton}>
        Generar nueva contraseña temporal<span className="sr-only"> para {admin.name}</span>
      </button>
      {error && <p role="alert" className="w-full text-body-md text-lv-error">{error}</p>}
    </li>
  );
}

function StoreRow({ plazaId, store, onChanged, onIssued }: {
  plazaId: string;
  store: PlazaDetail["stores"][number];
  onChanged: () => void;
  onIssued: (issued: Issued) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const { renewalsNotStopped } = await apiFetch<{ renewalsNotStopped?: number }>(`/superadmin/plazas/${encodeURIComponent(plazaId)}/stores/${encodeURIComponent(store.id)}`, SUPERADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ active: !store.active }),
      });
      onChanged();
      if (renewalsNotStopped) setError("El local quedó inactivo, pero no pudimos detener la renovación de su plan. Cancélala en Mercado Pago.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos cambiar el locatario.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!store.retailer) return;
    setBusy(true);
    setError(null);
    try {
      await resetPassword(
        `/superadmin/plazas/${encodeURIComponent(plazaId)}/stores/${encodeURIComponent(store.id)}/temporary-password`,
        `${store.retailer.name} (${store.name})`,
        onIssued,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos generar la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-title-sm text-lv-on-surface wrap-anywhere">
          {store.name}
          <span className="text-body-sm text-lv-on-surface-variant">{store.category}</span>
          <span className={store.active ? greenPill : outlinePill}>{store.active ? "Activo" : "Inactivo"}</span>
        </p>
        <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{store.retailer?.email ?? "Sin responsable asignado"}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {store.retailer && (
          <button type="button" disabled={busy} onClick={reset} className={outlineButton}>
            Generar nueva contraseña temporal<span className="sr-only"> para {store.name}</span>
          </button>
        )}
        <button type="button" disabled={busy} onClick={toggle} className={store.active ? outlineButton : primaryButton}>
          {store.active ? "Desactivar" : "Activar"}<span className="sr-only"> {store.name}</span>
        </button>
      </div>
      {error && <p role="alert" className="w-full text-body-md text-lv-error">{error}</p>}
    </li>
  );
}

function NewAdminForm({ plazaId, onCreated }: { plazaId: string; onCreated: (issued: Issued) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<{ message: string; field: "email" | null } | null>(null);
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
      setError({
        message: err instanceof Error ? err.message : "No pudimos crear la cuenta.",
        field: err instanceof ApiError && err.status === 409 ? "email" : null,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 grid gap-4 border-t border-lv-outline-variant pt-6 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
      <Field id="admin-name" label="Nombre de quien administra" value={name} onChange={setName} required />
      <Field id="admin-email" label="Correo de quien administra" type="email" value={email} onChange={setEmail} required errorId={error?.field === "email" ? "new-admin-error" : undefined} />
      <button type="submit" disabled={saving} className={primaryButton}>
        {saving ? "Creando…" : "Crear cuenta de administración"}
      </button>
      <FormError id="new-admin-error" message={error?.message ?? null} className="lg:col-span-3" />
    </form>
  );
}

function NewStoreForm({ plazaId, onCreated }: { plazaId: string; onCreated: (issued: Issued) => void }) {
  const [form, setForm] = useState({ name: "", category: "", location: "", retailerName: "", retailerEmail: "" });
  const [error, setError] = useState<{ message: string; field: "email" | null } | null>(null);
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
      setError({
        message: err instanceof Error ? err.message : "No pudimos crear el locatario.",
        field: err instanceof ApiError && err.status === 409 ? "email" : null,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 grid gap-4 border-t border-lv-outline-variant pt-6 sm:grid-cols-2 lg:grid-cols-3">
      <h3 className="font-display text-headline-sm text-lv-on-surface sm:col-span-2 lg:col-span-3">Nuevo locatario</h3>
      <Field id="store-name" label="Nombre del local" value={form.name} onChange={set("name")} required />
      <Field id="store-category" label="Categoría" value={form.category} onChange={set("category")} required />
      <Field id="store-location" label="Ubicación en la plaza" value={form.location} onChange={set("location")} />
      <Field id="retailer-name" label="Nombre del responsable" value={form.retailerName} onChange={set("retailerName")} required />
      <Field id="retailer-email" label="Correo del responsable" type="email" value={form.retailerEmail} onChange={set("retailerEmail")} required errorId={error?.field === "email" ? "new-store-error" : undefined} />
      <div className="flex items-end">
        <button type="submit" disabled={saving} className={`w-full ${primaryButton}`}>
          {saving ? "Creando…" : "Crear locatario"}
        </button>
      </div>
      <FormError id="new-store-error" message={error?.message ?? null} className="sm:col-span-2 lg:col-span-3" />
    </form>
  );
}
