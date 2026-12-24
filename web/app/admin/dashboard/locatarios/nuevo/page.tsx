"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import ImageField from "../../../../components/portal/ImageField";
import LocationField from "../../../../components/portal/LocationField";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, field, fieldLabel, filterButton, insetCard, outlineButton, page, primaryButton, sectionTitle } from "../../../../components/portal/styles";
import TextField from "../../../../components/portal/TextField";
import { ADMIN_TOKEN_KEY, apiFetch } from "../../../../lib/api";
import { parseCoordinates } from "../../../../lib/coordinates";

const categories = ["Moda & Accesorios", "Belleza", "Hogar", "Tecnología", "Comida", "Entretenimiento", "Bienestar"];
const multipliers = [
  { value: 1, label: "1.0x" },
  { value: 1.5, label: "1.5x" },
  { value: 2, label: "2.0x" },
  { value: 3, label: "3.0x" },
];

export default function NuevoLocatarioPage() {
  const router = useRouter();
  const [legalName, setLegalName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [brandName, setBrandName] = useState("");
  const [category, setCategory] = useState(categories[0]);
  const [floor, setFloor] = useState("");
  const [unit, setUnit] = useState("");
  const [coordinates, setCoordinates] = useState("");
  const [repName, setRepName] = useState("");
  const [repEmail, setRepEmail] = useState("");
  const [multiplier, setMultiplier] = useState(1);
  const [logoUrl, setLogoUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);

  async function uploadFile(setUrl: (url: string) => void, file: File) {
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const result = await apiFetch<{ url: string }>("/admin/plaza/upload", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: form,
      });
      setUrl(result.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la imagen");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const position = parseCoordinates(coordinates);
    if (coordinates.trim() && !position) return setError("Escribe las coordenadas como «19.041400, -98.206300» o deja el campo vacío.");
    setSaving(true);
    try {
      // La contraseña temporal la genera la API; se muestra solo aquí y el locatario debe
      // cambiarla al entrar por primera vez.
      const created = await apiFetch<{ retailer: { email: string } | null; temporaryPassword?: string }>("/admin/stores", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({
          name: brandName,
          legalName,
          taxId,
          category,
          location: [floor, unit].filter(Boolean).join(" - "),
          ...position,
          logoUrl: logoUrl || undefined,
          coverUrl: coverUrl || undefined,
          pointsPerUnit: multiplier,
          retailer: { name: repName, email: repEmail },
        }),
      });
      if (!created.temporaryPassword) throw new Error("El locatario se registró, pero no recibimos la contraseña temporal. Pide a la administración de la plataforma que genere una nueva.");
      setCredentials({ email: created.retailer?.email ?? repEmail, password: created.temporaryPassword });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el locatario");
    } finally {
      setSaving(false);
    }
  }

  if (credentials) {
    return (
      <div className={page}>
        <PageHeader title="Locatario registrado con éxito" />
        <section aria-label="Credenciales del locatario" className={`flex max-w-2xl flex-col gap-5 p-6 ${card}`}>
          <p role="status" className="text-body-lg text-lv-on-surface">
            Entrega estas credenciales al locatario por un medio seguro. La contraseña temporal solo se muestra ahora;
            al entrar al Portal del locatario se le pedirá cambiarla por una de al menos 8 caracteres.
          </p>
          <dl className={`flex flex-col gap-3 p-4 ${insetCard}`}>
            <div>
              <dt className="text-body-md text-lv-on-surface-variant">Correo</dt>
              <dd className="text-title-md text-lv-on-surface wrap-anywhere">{credentials.email}</dd>
            </div>
            <div>
              <dt className="text-body-md text-lv-on-surface-variant">Contraseña temporal</dt>
              <dd data-testid="retailer-temporary-password" className="select-all font-mono text-title-md text-lv-primary wrap-anywhere">{credentials.password}</dd>
            </div>
          </dl>
          <button type="button" onClick={() => router.push("/admin/dashboard/locatarios")} className={`self-start ${primaryButton}`}>
            Volver a Locatarios
          </button>
        </section>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className={page}>
      <PageHeader
        title="Registrar locatario"
        description="Completa los datos para integrar una nueva marca al programa de la plaza. Los campos con * son necesarios para completar el alta."
      />

      <div className={`divide-y divide-lv-outline-variant px-6 ${card}`}>
        <Section title="Información del locatario">
          <TextField label="Razón social" placeholder="Ej. Comercializadora Ejemplo S.A. de C.V." value={legalName} onChange={setLegalName} className="sm:col-span-2" />
          <TextField label="RFC" placeholder="Ej. LRG900101ABC" value={taxId} onChange={setTaxId} />
          <TextField label="Nombre comercial" placeholder="Ej. Casa Alameda" value={brandName} onChange={setBrandName} required />
        </Section>

        <Section title="Clasificación y ubicación">
          <label className={`sm:col-span-2 ${fieldLabel}`}>
            Categoría
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <TextField label="Nivel o piso" placeholder="Ej. Nivel 2" value={floor} onChange={setFloor} />
          <TextField label="Local" placeholder="Ej. L204" value={unit} onChange={setUnit} />
          <LocationField value={coordinates} onChange={setCoordinates} className="sm:col-span-2" />
        </Section>

        <Section title="Contacto administrativo">
          <TextField label="Nombre del representante" placeholder="Nombre completo" value={repName} onChange={setRepName} required className="sm:col-span-2" />
          <TextField label="Correo profesional" type="email" placeholder="representante@marca.com" value={repEmail} onChange={setRepEmail} required className="sm:col-span-2" />
        </Section>

        <Section title="Puntos">
          <div role="group" aria-labelledby="multiplicador" className="flex flex-col gap-3 sm:col-span-2">
            <p id="multiplicador" className={fieldLabel}>Multiplicador de puntos inicial</p>
            <div className="flex flex-wrap gap-2">
              {multipliers.map((m) => (
                <button type="button" key={m.label} aria-pressed={multiplier === m.value} onClick={() => setMultiplier(m.value)} className={filterButton(multiplier === m.value)}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-body-md text-lv-on-surface-variant">Con 1.0x, el socio gana 1 punto por cada peso de compra.</p>
          </div>
        </Section>

        <Section title="Imágenes">
          <ImageField label="Logo de marca" hint="PNG o JPG cuadrado, ideal 500 × 500 px." url={logoUrl} onFile={(f) => uploadFile(setLogoUrl, f)} />
          <ImageField label="Foto de portada" hint="PNG o JPG horizontal, ideal 1920 × 1080 px." url={coverUrl} onFile={(f) => uploadFile(setCoverUrl, f)} />
        </Section>
      </div>

      {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}

      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={() => router.push("/admin/dashboard/locatarios")} className={outlineButton}>Cancelar</button>
        <button type="submit" disabled={saving} className={primaryButton}>
          {saving ? "Registrando…" : "Registrar locatario"}
        </button>
      </div>
    </form>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-5 py-6 lg:grid-cols-[240px_1fr]">
      <h2 className={sectionTitle}>{title}</h2>
      <div className="grid gap-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}
