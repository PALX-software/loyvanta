"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ADMIN_TOKEN_KEY, apiFetch, fileUrl } from "../../../../lib/api";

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
          logoUrl: logoUrl || undefined,
          coverUrl: coverUrl || undefined,
          pointsPerUnit: multiplier,
          retailer: { name: repName, email: repEmail },
        }),
      });
      if (!created.temporaryPassword) throw new Error("El comercio se registró, pero no recibimos la contraseña temporal. Pide a la administración de la plataforma que genere una nueva.");
      setCredentials({ email: created.retailer?.email ?? repEmail, password: created.temporaryPassword });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el comercio");
    } finally {
      setSaving(false);
    }
  }

  if (credentials) {
    return (
      <div className="mx-auto max-w-xl px-8 py-16 text-center">
        <p className="text-sm font-bold text-mp-gold">★ ALTA DE LOCATARIO</p>
        <h1 className="mt-2 text-2xl font-bold text-mp-navy">Comercio registrado con éxito</h1>
        <div className="mt-6 rounded-2xl bg-white p-6 text-left shadow-sm">
          <p role="status" className="text-sm text-mp-navy/70">
            Entrega estas credenciales al locatario por un medio seguro. La contraseña temporal solo se muestra ahora;
            al entrar al Panel de comercio se le pedirá cambiarla por una de al menos 8 caracteres.
          </p>
          <div className="mt-4 rounded-lg bg-mp-surface p-4 text-sm">
            <p><span className="font-semibold text-mp-navy">Correo:</span> {credentials.email}</p>
            <p className="mt-1">
              <span className="font-semibold text-mp-navy">Contraseña temporal:</span>{" "}
              <span data-testid="retailer-temporary-password" className="select-all font-mono font-bold text-mp-navy">{credentials.password}</span>
            </p>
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
        <span>★</span> ALTA DE LOCATARIO
      </p>
      <h1 className="mt-2 text-3xl font-bold text-mp-navy">Registrar nuevo locatario</h1>
      <p className="mt-3 max-w-xl text-sm text-mp-navy/60">
        Completa los datos para integrar una nueva marca al programa de la plaza. Asegúrate de que toda la
        información legal y administrativa sea precisa para completar el alta.
      </p>

      {/* 1 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Información del comercio</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Datos fiscales y de identidad de marca para el registro oficial.</p>
        </div>
        <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
          <Field label="Razón social del negocio" placeholder="Ej. Comercializadora Ejemplo S.A. de C.V." value={legalName} onChange={setLegalName} className="sm:col-span-2" />
          <Field label="RFC / Identificación fiscal" placeholder="LRG900101-ABC" value={taxId} onChange={setTaxId} />
          <Field label="Nombre comercial" placeholder="Ej. Casa Alameda" value={brandName} onChange={setBrandName} required />
        </div>
      </section>

      {/* 2 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Clasificación y ubicación</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Define la categoría comercial y el espacio físico asignado dentro de la plaza.</p>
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
          <Field label="Nivel / piso" placeholder="Piso 2" value={floor} onChange={setFloor} />
          <Field label="Local" placeholder="L-204" value={unit} onChange={setUnit} />
        </div>
      </section>

      {/* 3 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Contacto administrativo</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Persona encargada de la comunicación operativa y financiera.</p>
        </div>
        <div className="grid gap-6 rounded-2xl bg-white p-8 shadow-sm sm:grid-cols-2">
          <Field label="Nombre del representante" placeholder="Nombre completo" value={repName} onChange={setRepName} required className="sm:col-span-2" />
          <Field label="Correo profesional" type="email" placeholder="representante@marca.com" value={repEmail} onChange={setRepEmail} required />
          <Field label="Teléfono de contacto" placeholder="+52 55 0000 0000" value={repPhone} onChange={setRepPhone} />
        </div>
      </section>

      {/* 4 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Configuración de recompensas</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Define los incentivos iniciales para los socios del programa de la plaza.</p>
        </div>
        <div className="rounded-2xl bg-white p-8 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-mp-navy/50">Multiplicador de puntos inicial</p>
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
        </div>
      </section>

      {/* 5 */}
      <section className="mt-10 grid gap-8 md:grid-cols-[260px_1fr]">
        <div>
          <h2 className="font-bold text-mp-navy">Imágenes del comercio</h2>
          <p className="mt-1 text-sm text-mp-navy/50">Logotipo y fotografía de portada para el perfil digital en la app de Loyvanta.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <UploadBox
            label="Logo de marca"
            hint="SVG o PNG transparente (500x500px)"
            preview={fileUrl(logoUrl)}
            inputRef={logoInputRef}
            onFile={(f) => uploadFile(setLogoUrl, f)}
          />
          <UploadBox
            label="Foto de portada"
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
