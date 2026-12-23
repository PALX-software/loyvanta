"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch, fileUrl } from "../../../../lib/api";

const categories = ["Moda & Accesorios", "Belleza", "Hogar", "Tecnología", "Comida", "Entretenimiento", "Bienestar"];
const multipliers = [
  { value: 1, label: "1.0x" },
  { value: 1.5, label: "1.5x" },
  { value: 2, label: "2.0x" },
  { value: 3, label: "VIP Special" },
];

function generatePassword() {
  return Math.random().toString(36).slice(2, 10) + "!A1";
}

export default function NuevoLocatarioPage() {
  const router = useRouter();
  const [legalName, setLegalName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [brandName, setBrandName] = useState("");
  const [category, setCategory] = useState(categories[0]);
  const [floor, setFloor] = useState("");
  const [unit, setUnit] = useState("");
  const [repName, setRepName] = useState("");
  const [repEmail, setRepEmail] = useState("");
  const [repPhone, setRepPhone] = useState("");
  const [multiplier, setMultiplier] = useState(1);
  const [logoUrl, setLogoUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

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
    setSaving(true);
    const password = generatePassword();
    try {
      await apiFetch("/admin/stores", ADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({
          name: brandName,
          legalName,
          taxId,
          category,
          location: [floor, unit].filter(Boolean).join(" - "),
          logoUrl: logoUrl || undefined,
          coverUrl: coverUrl || undefined,
          pointsPerUnit: multiplier,
          retailer: { name: repName, email: repEmail, password },
        }),
      });
      setCredentials({ email: repEmail, password });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el comercio");
    } finally {
      setSaving(false);
    }
  }

  if (credentials) {
    return (
      <div className="mx-auto max-w-xl px-8 py-16 text-center">
        <p className="text-sm font-bold text-mp-gold">★ PLATINUM PARTNER PROGRAM</p>
        <h1 className="mt-2 text-2xl font-bold text-mp-navy">Comercio registrado con éxito</h1>
        <div className="mt-6 rounded-2xl bg-white p-6 text-left shadow-sm">
          <p className="text-sm text-mp-navy/60">
            Comparte estas credenciales temporales con el locatario para que acceda al Panel de Comercio.
          </p>
          <div className="mt-4 rounded-lg bg-mp-surface p-4 text-sm">
            <p><span className="font-semibold text-mp-navy">Correo:</span> {credentials.email}</p>
            <p className="mt-1"><span className="font-semibold text-mp-navy">Contraseña temporal:</span> {credentials.password}</p>
          </div>
        </div>
        <button
          onClick={() => router.push("/admin/dashboard/locatarios")}
          className="mt-8 rounded-lg bg-mp-navy px-6 py-3 text-xs font-bold tracking-wide text-white hover:bg-mp-navy-light"
        >
          VOLVER A GESTIÓN DE LOCATARIOS
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-4xl px-8 py-10">
      <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-mp-gold">
        <span>★</span> PLATINUM PARTNER PROGRAM
      </p>
      <h1 className="mt-2 text-3xl font-bold text-mp-navy">Registrar Nuevo Locatario</h1>
      <p className="mt-3 max-w-xl text-sm text-mp-navy/60">
        Complete los detalles para integrar una nueva marca al ecosistema Loyvanta Malls. Asegúrese de que toda la
        información legal y administrativa sea precisa para el proceso de onboarding premium.
      </p>

      {/* 1 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Información del Comercio</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Datos fiscales y de identidad de marca para el registro oficial.</p>
        </div>
        <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
          <Field label="Razón Social del Negocio" placeholder="Ej. Luxury Retail Group S.A. de C.V." value={legalName} onChange={setLegalName} className="sm:col-span-2" />
          <Field label="RFC / ID Legal" placeholder="LRG900101-ABC" value={taxId} onChange={setTaxId} />
          <Field label="Nombre Comercial (Brand Name)" placeholder="Ej. Loyvanta Couture" value={brandName} onChange={setBrandName} required />
        </div>
      </section>

      {/* 2 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Clasificación y Ubicación</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Defina la categoría comercial y el espacio físico asignado dentro del mall.</p>
        </div>
        <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wide text-mp-navy/50">Categoría</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-2 w-full border-b border-black/10 bg-transparent pb-2 text-sm text-mp-navy outline-none focus:border-mp-navy"
            >
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <Field label="Nivel / Piso" placeholder="Piso 2" value={floor} onChange={setFloor} />
          <Field label="Local" placeholder="L-204" value={unit} onChange={setUnit} />
        </div>
      </section>

      {/* 3 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Contacto Administrativo</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Persona encargada de la comunicación operativa y financiera.</p>
        </div>
        <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
          <Field label="Nombre del Representante" placeholder="Nombre Completo" value={repName} onChange={setRepName} required className="sm:col-span-2" />
          <Field label="Correo Profesional" type="email" placeholder="representante@marca.com" value={repEmail} onChange={setRepEmail} required />
          <Field label="Teléfono de Contacto" placeholder="+52 55 0000 0000" value={repPhone} onChange={setRepPhone} />
        </div>
      </section>

      {/* 4 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Configuración de Recompensas</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Defina los incentivos iniciales para los miembros del programa Loyvanta Rewards.</p>
        </div>
        <div className="rounded-2xl bg-white p-8 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-mp-navy/50">Multiplicador de Puntos Inicial</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {multipliers.map((m) => (
              <button
                type="button"
                key={m.label}
                onClick={() => setMultiplier(m.value)}
                className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                  multiplier === m.value ? "bg-mp-navy text-white" : "border border-black/10 text-mp-navy/70 hover:border-mp-navy/30"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {multiplier === 3 && (
            <div className="mt-5 flex gap-3 rounded-lg bg-mp-surface p-4">
              <span className="text-mp-gold">—</span>
              <div>
                <p className="text-xs font-bold tracking-wide text-mp-navy">BENEFICIOS PLATINUM ACTIVADOS</p>
                <p className="mt-1 text-sm text-mp-navy/60">
                  Este locatario ofrecerá acceso exclusivo a preventas y &apos;Private Shopping&apos; para miembros
                  Platinum por default.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 5 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Carga de Activos</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Logotipo y fotografía de portada para el perfil digital en la App de Loyvanta.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <UploadBox
            label="Logo de Marca"
            hint="SVG o PNG transparente (500x500px)"
            preview={fileUrl(logoUrl)}
            inputRef={logoInputRef}
            onFile={(f) => uploadFile(setLogoUrl, f)}
          />
          <UploadBox
            label="Foto de Portada"
            hint="JPG Alta Resolución (1920x1080px)"
            preview={fileUrl(coverUrl)}
            inputRef={coverInputRef}
            onFile={(f) => uploadFile(setCoverUrl, f)}
          />
        </div>
      </section>

      {error && <p className="mt-6 text-sm font-semibold text-red-600">{error}</p>}

      <div className="mt-12 flex items-center justify-end gap-4 border-t border-black/5 pt-8">
        <button
          type="button"
          onClick={() => router.push("/admin/dashboard/locatarios")}
          className="text-xs font-bold tracking-wide text-mp-navy/50 hover:text-mp-navy"
        >
          CANCELAR REGISTRO
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-mp-navy px-6 py-3 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light disabled:opacity-60"
        >
          {saving ? "REGISTRANDO..." : "REGISTRAR COMERCIO"}
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  placeholder,
  value,
  onChange,
  type = "text",
  required,
  className = "",
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="text-xs font-bold uppercase tracking-wide text-mp-navy/50">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-2 w-full border-b border-black/10 pb-2 text-sm text-mp-navy outline-none placeholder:text-mp-navy/30 focus:border-mp-navy"
      />
    </label>
  );
}

function UploadBox({
  label,
  hint,
  preview,
  inputRef,
  onFile,
}: {
  label: string;
  hint: string;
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
          <span className="text-2xl text-mp-navy/40">🖼️</span>
          <p className="mt-3 text-sm font-semibold text-mp-navy">{label}</p>
          <p className="mt-1 max-w-[70%] text-xs text-mp-navy/40">{hint}</p>
        </>
      )}
    </button>
  );
}
