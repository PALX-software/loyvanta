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
  status: string;
}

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
  status: "DRAFT",
};

const sections = [
  { id: "informacion", icon: "ⓘ", label: "Información General" },
  { id: "especificaciones", icon: "📐", label: "Especificaciones Técnicas" },
  { id: "marca", icon: "🔊", label: "Configuración de Marca" },
  { id: "resumen", icon: "📋", label: "Resumen" },
];

export default function PlazaRegistrationPage() {
  // Desmonta el formulario si la sesión se cierra, vence o cambia en esta u otra pestaña.
  const active = useRoleSession("admin");
  if (!active) return null;
  return <PlazaRegistration />;
}

function PlazaRegistration() {
  const router = useRouter();
  const [data, setData] = useState<PlazaData>(empty);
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
    apiFetch<Record<string, unknown> | null>("/admin/plaza", ADMIN_TOKEN_KEY)
      .then((plaza) => {
        if (!plaza) return;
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
          status: (plaza.status as string) ?? "DRAFT",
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

  async function save(status: "DRAFT" | "COMPLETE") {
    setSaving(status === "DRAFT" ? "draft" : "final");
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
          status,
        }),
      });
      savedImages.current = { logoUrl: data.logoUrl, facadeUrl: data.facadeUrl };
      if (status === "COMPLETE") router.push("/admin/dashboard");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo guardar la plaza.");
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
          <p className="text-lg font-black tracking-tight text-mp-navy">LOYVANTA MALL</p>
          <p className="text-[10px] font-semibold tracking-wide text-mp-navy/40">REGISTRO DE PLAZA</p>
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

        <div className="mt-auto pt-10">
          <button
            onClick={() => save("COMPLETE")}
            disabled={saving !== null}
            className="w-full rounded-lg bg-mp-navy py-3 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light disabled:opacity-60"
          >
            {saving === "final" ? "GUARDANDO..." : "FINALIZAR REGISTRO"}
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 px-12 py-10">
        <h1 className="text-2xl font-bold text-mp-navy">Registrar Nueva Plaza Comercial</h1>
        <p className="mt-2 max-w-xl text-sm text-mp-navy/60">
          Ingrese los detalles maestros del centro comercial para integrarlo al ecosistema Loyvanta.
        </p>

        {/* 01 */}
        <section id="informacion" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">01. Información General</p>
            <p className="mt-1 text-sm text-mp-navy/50">Datos legales y ubicación geográfica de la propiedad.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Nombre de la Plaza" placeholder="ej. Loyvanta Santa Fe" {...field("name")} />
            <TextField label="Razón Social" placeholder="Inmobiliaria Loyvanta S.A." {...field("legalName")} />
            <TextField label="NIT / ID Fiscal" placeholder="000-000000-0" {...field("taxId")} />
            <div />
            <TextField label="Dirección Completa" placeholder="Av. de la Reforma 450" {...field("address")} />
            <TextField label="Ciudad" placeholder="Ciudad de México" {...field("city")} />
          </div>
        </section>

        {/* 02 */}
        <section id="especificaciones" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">02. Capacidades y Especificaciones</p>
            <p className="mt-1 text-sm text-mp-navy/50">Métricas operativas y dimensiones físicas del complejo comercial.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Total de Locales" placeholder="150" {...field("totalStores")} />
            <TextField label="Número de Niveles" placeholder="4" {...field("levels")} />
            <TextField label="Estacionamiento (Cajones)" placeholder="2400" {...field("parkingSpots")} />
            <TextField label="Área Comercial Total (m2)" placeholder="45000" {...field("areaM2")} />
          </div>
        </section>

        {/* 03 */}
        <section className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">03. Contacto de Operaciones</p>
            <p className="mt-1 text-sm text-mp-navy/50">Personal clave responsable de la gestión diaria de la plaza.</p>
          </div>
          <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
            <TextField label="Nombre del Gerente General" placeholder="Nombre completo" {...field("managerName")} />
            <div />
            <TextField label="Correo Institucional" placeholder="gerencia@ejemplo.com" {...field("managerEmail")} />
            <TextField label="Teléfono de Oficinas" placeholder="+52 55 0000 0000" {...field("managerPhone")} />
          </div>
        </section>

        {/* 04 */}
        <section id="marca" className="mt-12 grid gap-8 md:grid-cols-[280px_1fr]">
          <div>
            <p className="text-sm font-semibold text-mp-navy">04. Carga de Activos de Marca</p>
            <p className="mt-1 text-sm text-mp-navy/50">Material visual para la personalización de la plataforma y marketing.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <UploadBox
              label="Logotipo de la Plaza"
              hint="PNG o SVG. Fondo transparente recomendado."
              icon="⇧"
              preview={fileUrl(data.logoUrl)}
              inputRef={logoInputRef}
              onFile={(f) => uploadFile("logoUrl", f)}
            />
            <UploadBox
              label="Fotografía de Fachada"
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
            {saving === "final" ? "GUARDANDO..." : "FINALIZAR REGISTRO DE PLAZA"}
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
