"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch, fileUrl } from "../../lib/api";
import { LoadingState } from "../../lib/resource";
import { useRoleSession } from "../../lib/session";

interface PlazaData {
  name: string;
  legalName: string;
  taxId: string;
  address: string;
  city: string;
  totalStores: string;
  levels: string;
  parkingSpots: string;
  areaM2: string;
  managerName: string;
  managerEmail: string;
  managerPhone: string;
  logoUrl: string;
  facadeUrl: string;
  profileStatus: string;
}

interface PlazaIdentity {
  slug: string;
  status: string;
}

const PLAZA_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Activa",
  DRAFT: "En preparación",
  SUSPENDED: "Suspendida",
};

const empty: PlazaData = {
  name: "",
  legalName: "",
  taxId: "",
  address: "",
  city: "",
  totalStores: "",
  levels: "",
  parkingSpots: "",
  areaM2: "",
  managerName: "",
  managerEmail: "",
  managerPhone: "",
  logoUrl: "",
  facadeUrl: "",
  profileStatus: "DRAFT",
};

const sections = [
  { id: "informacion", icon: "ⓘ", label: "Información general" },
  { id: "especificaciones", icon: "📐", label: "Especificaciones técnicas" },
  { id: "marca", icon: "🔊", label: "Configuración de marca" },
  { id: "resumen", icon: "📋", label: "Resumen" },
];

export default function PlazaProfilePage() {
  // Desmonta el formulario si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("admin");
  if (!active) return null;
  return <PlazaProfile />;
}

function PlazaProfile() {
  const router = useRouter();
  const [data, setData] = useState<PlazaData>(empty);
  const [identity, setIdentity] = useState<PlazaIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"draft" | "final" | null>(null);
  const [activeSection, setActiveSection] = useState("informacion");
  const logoInputRef = useRef<HTMLInputElement>(null);
  const facadeInputRef = useRef<HTMLInputElement>(null);
  // Imágenes tal como están guardadas: solo se envían si cambian, para que un valor antiguo
  // que ya no pasa la validación no impida guardar el resto de la ficha.
  const savedImages = useRef({ logoUrl: "", facadeUrl: "" });

  function load() {
    apiFetch<Record<string, unknown>>("/admin/plaza", ADMIN_TOKEN_KEY)
      .then((plaza) => {
        setIdentity({ slug: plaza.slug as string, status: plaza.status as string });
        setData({
          name: (plaza.name as string) ?? "",
          legalName: (plaza.legalName as string) ?? "",
          taxId: (plaza.taxId as string) ?? "",
          address: (plaza.address as string) ?? "",
          city: (plaza.city as string) ?? "",
          totalStores: plaza.totalStores?.toString() ?? "",
          levels: plaza.levels?.toString() ?? "",
          parkingSpots: plaza.parkingSpots?.toString() ?? "",
          areaM2: plaza.areaM2?.toString() ?? "",
          managerName: (plaza.managerName as string) ?? "",
          managerEmail: (plaza.managerEmail as string) ?? "",
          managerPhone: (plaza.managerPhone as string) ?? "",
          logoUrl: (plaza.logoUrl as string) ?? "",
          facadeUrl: (plaza.facadeUrl as string) ?? "",
          profileStatus: (plaza.profileStatus as string) ?? "DRAFT",
        });
        savedImages.current = {
          logoUrl: (plaza.logoUrl as string) ?? "",
          facadeUrl: (plaza.facadeUrl as string) ?? "",
        };
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  function retry() {
    setLoading(true);
    setLoadFailed(false);
    load();
  }

  function field(key: keyof PlazaData) {
    return {
      value: data[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setData((d) => ({ ...d, [key]: e.target.value })),
    };
  }

  async function uploadFile(key: "logoUrl" | "facadeUrl", file: File) {
    const form = new FormData();
    form.append("file", file);
    setActionError(null);
    try {
      const result = await apiFetch<{ url: string }>("/admin/plaza/upload", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: form,
      });
      setData((d) => ({ ...d, [key]: result.url }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo subir la imagen.");
    }
  }

  async function save(profileStatus: "DRAFT" | "COMPLETE") {
    setSaving(profileStatus === "DRAFT" ? "draft" : "final");
    setActionError(null);
    try {
      await apiFetch("/admin/plaza", ADMIN_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({
          name: data.name,
          legalName: data.legalName,
          taxId: data.taxId,
          address: data.address,
          city: data.city,
          totalStores: data.totalStores ? Number(data.totalStores) : undefined,
          levels: data.levels ? Number(data.levels) : undefined,
          parkingSpots: data.parkingSpots ? Number(data.parkingSpots) : undefined,
          areaM2: data.areaM2 ? Number(data.areaM2) : undefined,
          managerName: data.managerName,
          managerEmail: data.managerEmail,
          managerPhone: data.managerPhone,
          ...(data.logoUrl !== savedImages.current.logoUrl ? { logoUrl: data.logoUrl } : {}),
          ...(data.facadeUrl !== savedImages.current.facadeUrl ? { facadeUrl: data.facadeUrl } : {}),
          profileStatus,
        }),
      });
      savedImages.current = { logoUrl: data.logoUrl, facadeUrl: data.facadeUrl };
      if (profileStatus === "COMPLETE") router.push("/admin/dashboard");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo guardar el perfil de la plaza.");
    } finally {
      setSaving(null);
    }
  }

  if (loading || loadFailed) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="los datos de la plaza" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-mp-surface">
      {/* Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-black/5 bg-white px-6 py-8">
        <div>
          <p className="text-lg font-black tracking-tight text-mp-navy">LOYVANTA</p>
          <p className="text-[10px] font-semibold tracking-wide text-mp-navy/40">PERFIL DE LA PLAZA</p>
        </div>

        <nav className="mt-10 space-y-1">
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              onClick={() => setActiveSection(s.id)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
                activeSection === s.id ? "bg-mp-surface text-mp-navy" : "text-mp-navy/50 hover:text-mp-navy"
              }`}
            >
              <span>{s.icon}</span>
              {s.label}
            </a>
          ))}
        </nav>

        <div className="mt-auto space-y-3 pt-10">
          <a href="/admin/dashboard" className="block text-center text-xs font-semibold text-mp-navy/60 hover:text-mp-navy">
            ← Volver al panel
          </a>
          <button
            onClick={() => save("COMPLETE")}
            disabled={saving !== null}
            className="w-full rounded-lg bg-mp-navy py-3 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {saving === "final" ? "GUARDANDO..." : "GUARDAR PERFIL"}
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 px-12 py-10">
        <h1 className="text-2xl font-bold text-mp-navy">Perfil de la plaza</h1>
        <p className="mt-2 max-w-xl text-sm text-mp-navy/60">
          Mantén al día los datos de tu plaza. Solo la administración de esta plaza puede verlos y editarlos.
        </p>
        {identity && (
          <p className="mt-4 max-w-xl rounded-lg bg-white px-4 py-3 text-xs text-mp-navy/70 shadow-sm">
            Identificador: <span className="font-mono font-semibold text-mp-navy">{identity.slug}</span>
            {" · "}Estado: <span className="font-semibold text-mp-navy">{PLAZA_STATUS_LABELS[identity.status] ?? identity.status}</span>
            <br />
            El identificador y el estado los administra el equipo de Loyvanta.
          </p>
        )}

        {/* 01 */}
        <section id="informacion" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">01. Información general</p>
            <p className="mt-1 text-sm text-mp-navy/50">Datos legales y ubicación geográfica de la propiedad.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Nombre de la plaza" placeholder="ej. Plaza Alameda" {...field("name")} />
            <TextField label="Razón social" placeholder="Inmobiliaria Loyvanta S.A." {...field("legalName")} />
            <TextField label="RFC" placeholder="ABC010101AB1" {...field("taxId")} />
            <div />
            <TextField label="Dirección completa" placeholder="Av. de la Reforma 450" {...field("address")} />
            <TextField label="Ciudad" placeholder="Ciudad de México" {...field("city")} />
          </div>
        </section>

        {/* 02 */}
        <section id="especificaciones" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">02. Capacidades y especificaciones</p>
            <p className="mt-1 text-sm text-mp-navy/50">Métricas operativas y dimensiones físicas del complejo comercial.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Total de locales" placeholder="150" {...field("totalStores")} />
            <TextField label="Número de niveles" placeholder="4" {...field("levels")} />
            <TextField label="Estacionamiento (Cajones)" placeholder="2400" {...field("parkingSpots")} />
            <TextField label="Área comercial total (m²)" placeholder="45000" {...field("areaM2")} />
          </div>
        </section>

        {/* 03 */}
        <section className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">03. Contacto de operaciones</p>
            <p className="mt-1 text-sm text-mp-navy/50">Personal clave responsable de la gestión diaria de la plaza.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Nombre del gerente general" placeholder="Nombre completo" {...field("managerName")} />
            <div />
            <TextField label="Correo institucional" placeholder="gerencia@ejemplo.com" {...field("managerEmail")} />
            <TextField label="Teléfono de oficinas" placeholder="+52 55 0000 0000" {...field("managerPhone")} />
          </div>
        </section>

        {/* 04 */}
        <section id="marca" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">04. Carga de activos de marca</p>
            <p className="mt-1 text-sm text-mp-navy/50">Material visual para la personalización de la plataforma y marketing.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <UploadBox
              label="Logotipo de la plaza"
              hint="PNG o SVG. Fondo transparente recomendado."
              icon="⇧"
              preview={fileUrl(data.logoUrl)}
              inputRef={logoInputRef}
              onFile={(f) => uploadFile("logoUrl", f)}
            />
            <UploadBox
              label="Fotografía de fachada"
              hint="JPG o PNG. Alta resolución."
              icon="📷"
              preview={fileUrl(data.facadeUrl)}
              inputRef={facadeInputRef}
              onFile={(f) => uploadFile("facadeUrl", f)}
            />
          </div>
        </section>

        {actionError && <p role="alert" className="mt-10 text-right text-xs font-semibold text-red-600">{actionError}</p>}

        <div id="resumen" className="mt-14 flex items-center justify-end gap-4 border-t border-black/5 pt-8">
          <button
            onClick={() => save("DRAFT")}
            disabled={saving !== null}
            className="rounded-lg border border-black/10 px-6 py-3 text-xs font-bold tracking-wide text-mp-navy transition hover:bg-black/5 disabled:opacity-60"
          >
            {saving === "draft" ? "GUARDANDO..." : "GUARDAR BORRADOR"}
          </button>
          <button
            onClick={() => save("COMPLETE")}
            disabled={saving !== null}
            className="rounded-lg bg-mp-navy px-6 py-3 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {saving === "final" ? "GUARDANDO..." : "GUARDAR Y MARCAR COMO COMPLETO"}
          </button>
        </div>
      </main>
    </div>
  );
}

function TextField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label className="block">
      <span className="text-sm text-mp-navy/70">{label}</span>
      <input
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className="mt-2 w-full border-b border-black/10 pb-2 text-sm text-mp-navy outline-none placeholder:text-mp-navy/30 focus:border-mp-navy"
      />
    </label>
  );
}

function UploadBox({
  label,
  hint,
  icon,
  preview,
  inputRef,
  onFile,
}: {
  label: string;
  hint: string;
  icon: string;
  preview: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFile: (file: File) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => inputRef.current?.click()}
      className="relative flex aspect-[4/3] flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-black/15 bg-white text-center transition hover:border-mp-navy/40"
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
        }}
      />
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt={label} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <>
          <span className="text-2xl text-mp-navy/40">{icon}</span>
          <p className="mt-3 text-sm font-semibold text-mp-navy">{label}</p>
          <p className="mt-1 max-w-[70%] text-xs text-mp-navy/40">{hint}</p>
        </>
      )}
    </button>
  );
}
