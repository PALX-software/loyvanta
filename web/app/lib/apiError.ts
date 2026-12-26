// Convierte el cuerpo de error de la API en un texto legible en español. Sin dependencias,
// para poder probarlo con `node --test` (scripts/api-error.test.mjs).

/** Nombres de campo que usa la API, en español para el usuario. */
const FIELD_LABELS: Record<string, string> = {
  name: "Nombre",
  code: "Código",
  email: "Correo",
  payerEmail: "Correo de Mercado Pago",
  password: "Contraseña",
  phone: "Teléfono",
  company: "Plaza, local o empresa",
  message: "Mensaje",
  tagline: "Lema",
  perks: "Servicios destacados",
  logoUrl: "Logotipo",
  coverUrl: "Portada",
  facadeUrl: "Fachada",
  legalName: "Nombre o razón social",
  taxRegime: "Régimen fiscal",
  postalCode: "Código postal",
  cfdiUse: "Uso de la factura",
  uuid: "Folio fiscal",
  acceptedTerms: "Condiciones de contratación",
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
  title: "Título",
  description: "Descripción",
  value: "Qué recibe el socio",
  type: "Tipo",
  storeId: "Dónde se usa",
  expiresAt: "Vigencia",
  startsAt: "Empieza",
  endsAt: "Termina",
  respondBy: "Responder a más tardar el",
  request: "Qué pides a los locatarios",
  storeIds: "Locales invitados",
  maxClaims: "Límite de cupones",
  minTier: "Quién la puede obtener",
  latitude: "Coordenadas",
  longitude: "Coordenadas",
};

// Mensajes predeterminados de zod (en inglés): se sustituyen por uno genérico en español.
const ZOD_DEFAULT = /^(invalid|too (big|small)|expected|required|unrecognized|string must|number must|array must)/i;

function readable(message: unknown): string | null {
  if (typeof message !== "string" || message.trim() === "") return null;
  return ZOD_DEFAULT.test(message) ? "revisa este dato" : message;
}

/** Inicio del texto cuando la API no envió un mensaje propio. */
export const GENERIC_ERROR_PREFIX = "No se pudo completar la solicitud";

/**
 * Texto para un error de la API. Formatos aceptados:
 * - `{ error: "texto", details: { formErrors, fieldErrors } }` (API actual para datos inválidos):
 *   se arma el detalle por campo desde `details` y, si no aporta nada, se usa `error`.
 * - `{ error: "texto" }`.
 * - `{ error: { formErrors, fieldErrors } }` (API anterior; se mantiene mientras convivan versiones).
 */
export function apiErrorMessage(body: unknown, status: number): string {
  const b = body as { error?: unknown; details?: unknown } | null;
  const error = b?.error;
  if (typeof error === "string" && error.trim() !== "") {
    const fromDetails = b?.details && typeof b.details === "object" ? zodMessage(b.details) : null;
    return fromDetails ?? error;
  }
  if (error && typeof error === "object") return zodMessage(error) ?? "Revisa los datos e intenta de nuevo.";
  return `${GENERIC_ERROR_PREFIX} (${status}).`;
}

/** Mensaje a partir de `{ formErrors, fieldErrors }` de zod; null si no hay nada legible. */
function zodMessage(error: object): string | null {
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
  return null;
}
