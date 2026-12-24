"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ImageField from "../../components/portal/ImageField";
import PageHeader from "../../components/portal/PageHeader";
import { card, greenPill, outlineButton, outlinePill, page, primaryButton, sectionTitle } from "../../components/portal/styles";
import TextField from "../../components/portal/TextField";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../lib/api";
import { LoadingState } from "../../lib/resource";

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

export default function PlazaProfilePage() {
  const router = useRouter();
  const [data, setData] = useState<PlazaData>(empty);
  const [identity, setIdentity] = useState<PlazaIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"draft" | "final" | null>(null);
  const [saved, setSaved] = useState(false);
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
      readOnly: saving !== null,
      onChange: (value: string) => {
        setSaved(false);
        setData((d) => ({ ...d, [key]: value }));
      },
    };
  }

  async function uploadFile(key: "logoUrl" | "facadeUrl", file: File) {
    const form = new FormData();
    form.append("file", file);
    setActionError(null);
    setSaved(false);
    try {
      const result = await apiFetch<{ url: string }>("/admin/plaza/upload", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: form,
      });
      setSaved(false);
      setData((d) => ({ ...d, [key]: result.url }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo subir la imagen.");
    }
  }

  async function save(profileStatus: "DRAFT" | "COMPLETE") {
    setSaving(profileStatus === "DRAFT" ? "draft" : "final");
    setSaved(false);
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
      else setSaved(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo guardar el perfil de la plaza.");
    } finally {
      setSaving(null);
    }
  }

  const header = (
    <PageHeader
      title="Perfil de la plaza"
      description="Mantén al día los datos de tu plaza. Solo la administración de esta plaza puede verlos y editarlos."
    />
  );

  if (loading || loadFailed) {
    return (
      <div className={page}>
        {header}
        <LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="los datos de la plaza" />
      </div>
    );
  }

  return (
    <div className={page}>
      {header}

      {identity && (
        <section aria-label="Identificador y estado" className={`flex flex-col gap-1 p-6 text-body-md text-lv-on-surface-variant ${card}`}>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>Identificador: <span className="font-mono text-mono-md text-lv-on-surface">{identity.slug}</span></span>
            <span>Estado: <span className={identity.status === "ACTIVE" ? greenPill : outlinePill}>{PLAZA_STATUS_LABELS[identity.status] ?? identity.status}</span></span>
          </p>
          <p>El identificador y el estado los administra el equipo de Loyvanta.</p>
        </section>
      )}

      <Section title="Información general">
        <TextField label="Nombre" placeholder="Ej. Plaza Alameda" {...field("name")} />
        <TextField label="Razón social" placeholder="Ej. Inmobiliaria Ejemplo S.A. de C.V." {...field("legalName")} />
        <TextField label="RFC" placeholder="Ej. ABC010101AB1" {...field("taxId")} />
        <TextField label="Ciudad" placeholder="Ej. Ciudad de México" {...field("city")} />
        <TextField label="Dirección completa" placeholder="Ej. Av. de la Reforma 450" {...field("address")} className="sm:col-span-2" />
      </Section>

      <Section title="Capacidades">
        <TextField label="Total de locales" inputMode="numeric" placeholder="150" {...field("totalStores")} />
        <TextField label="Número de niveles" inputMode="numeric" placeholder="4" {...field("levels")} />
        <TextField label="Cajones de estacionamiento" inputMode="numeric" placeholder="2400" {...field("parkingSpots")} />
        <TextField label="Área comercial total (m²)" inputMode="decimal" placeholder="45000" {...field("areaM2")} />
      </Section>

      <Section title="Contacto de operaciones">
        <TextField label="Gerente general" placeholder="Nombre completo" {...field("managerName")} className="sm:col-span-2" />
        <TextField label="Correo institucional" type="email" placeholder="gerencia@ejemplo.com" {...field("managerEmail")} />
        <TextField label="Teléfono" type="tel" placeholder="+52 55 0000 0000" {...field("managerPhone")} />
      </Section>

      <Section title="Imágenes">
        <ImageField label="Logotipo" hint="PNG o JPG cuadrado." url={data.logoUrl} onFile={(f) => uploadFile("logoUrl", f)} />
        <ImageField label="Fotografía de fachada" hint="PNG o JPG en alta resolución." url={data.facadeUrl} onFile={(f) => uploadFile("facadeUrl", f)} />
      </Section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {saved && <p role="status" className="mr-auto text-body-md text-lv-success">Borrador guardado.</p>}
        {actionError && <p role="alert" className="mr-auto text-body-md text-lv-error">{actionError}</p>}
        <button type="button" onClick={() => save("DRAFT")} disabled={saving !== null} className={outlineButton}>
          {saving === "draft" ? "Guardando…" : "Guardar borrador"}
        </button>
        <button type="button" onClick={() => save("COMPLETE")} disabled={saving !== null} className={primaryButton}>
          {saving === "final" ? "Guardando…" : "Guardar y marcar como completo"}
        </button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`flex flex-col gap-5 p-6 ${card}`}>
      <h2 className={sectionTitle}>{title}</h2>
      <div className="grid gap-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}
