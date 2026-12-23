// Convierte el cuerpo de error de la API en un texto legible en español. Sin dependencias,
// para poder probarlo con `node --test` (scripts/api-error.test.mjs).

/** Nombres de campo que usa la API, en español para el usuario. */
const FIELD_LABELS: Record<string, string> = {
  name: "Nombre",
  email: "Correo",
  password: "Contraseña",
  phone: "Teléfono",
  company: "Plaza, local o empresa",
  message: "Mensaje",
  tagline: "Lema",
  perks: "Servicios destacados",
  logoUrl: "Logotipo",
  coverUrl: "Portada",
  facadeUrl: "Fachada",
  legalName: "Razón social",
  taxId: "RFC",
  address: "Dirección",
  city: "Ciudad",
  totalStores: "Total de locales",
  levels: "Niveles",
  parkingSpots: "Cajones de estacionamiento",
  areaM2: "Superficie (m²)",
  managerName: "Nombre del responsable",
  managerEmail: "Correo del responsable",
  managerPhone: "Teléfono del responsable",
  category: "Categoría",
  location: "Ubicación",
  amount: "Monto",
  memberCode: "Código de socio",
  pointsCost: "Puntos",
  pointsPerUnit: "Puntos por peso",
};

// Mensajes predeterminados de zod (en inglés): se sustituyen por uno genérico en español.
const ZOD_DEFAULT = /^(invalid|too (big|small)|expected|required|unrecognized|string must|number must|array must)/i;

function readable(message: unknown): string | null {
  if (typeof message !== "string" || message.trim() === "") return null;
  return ZOD_DEFAULT.test(message) ? "revisa este dato" : message;
}

/** Inicio del texto cuando la API no envió un mensaje propio. */
export const GENERIC_ERROR_PREFIX = "No se pudo completar la solicitud";

/** Texto para un error de la API: string, `{ formErrors, fieldErrors }` de zod o desconocido. */
export function apiErrorMessage(body: unknown, status: number): string {
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string" && error.trim() !== "") return error;
  if (error && typeof error === "object") {
    const { formErrors, fieldErrors } = error as { formErrors?: unknown; fieldErrors?: unknown };
    const parts: string[] = [];
    if (Array.isArray(formErrors)) {
      for (const m of formErrors) {
        const text = readable(m);
        if (text) parts.push(text === "revisa este dato" ? "Revisa los datos enviados" : text);
      }
    }
    if (fieldErrors && typeof fieldErrors === "object") {
      for (const [field, messages] of Object.entries(fieldErrors as Record<string, unknown>)) {
        const first = Array.isArray(messages) ? messages.map(readable).find(Boolean) : null;
        if (first) parts.push(`${FIELD_LABELS[field] ?? field}: ${first}`);
      }
    }
    const unique = [...new Set(parts)];
    if (unique.length > 0) return `${unique.join(". ")}.`.replace(/\.\.$/, ".");
    return "Revisa los datos e intenta de nuevo.";
  }
  return `${GENERIC_ERROR_PREFIX} (${status}).`;
}
