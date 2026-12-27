import type { ZodError } from "zod";

// Respuesta 400 para datos inválidos. `error` es siempre un texto en español que los clientes
// (web y móvil) pueden mostrar tal cual; `details` conserva el `flatten()` de zod para quien
// quiera marcar campo por campo (web/app/lib/apiError.ts lo usa si viene).

const FIELD_LABELS: Record<string, string> = {
  name: "nombre",
  email: "correo",
  payerEmail: "correo de Mercado Pago",
  password: "contraseña",
  phone: "teléfono",
  amount: "monto",
  memberCode: "código de socio",
  latitude: "ubicación",
  longitude: "ubicación",
  message: "mensaje",
  messages: "mensaje",
  category: "categoría",
  pointsCost: "puntos",
  title: "título",
  description: "descripción",
  value: "valor",
  type: "tipo",
  storeId: "local",
  expiresAt: "vigencia",
  startsAt: "fecha de inicio",
  endsAt: "fecha en que termina",
  respondBy: "fecha para responder",
  request: "qué pides a los locatarios",
  storeIds: "locales invitados",
  maxClaims: "límite de cupones",
  minTier: "nivel de los socios",
  pointsPerUnit: "puntos por peso",
  tagline: "lema",
  perks: "servicios destacados",
  plazaSlug: "plaza",
  slug: "identificador de la plaza",
  currentPassword: "contraseña actual",
  newPassword: "contraseña nueva",
  code: "código",
  city: "ciudad",
  status: "estado",
  acceptedTerms: "aceptación de las condiciones",
  taxId: "RFC",
  legalName: "nombre o razón social",
  taxRegime: "régimen fiscal",
  postalCode: "código postal",
  cfdiUse: "uso de la factura",
  uuid: "folio fiscal",
};

export type ValidationErrorBody = {
  error: string;
  code: "VALIDATION_ERROR";
  details: { formErrors: string[]; fieldErrors: Record<string, string[] | undefined> };
};

export function validationErrorBody(err: ZodError): ValidationErrorBody {
  const details = err.flatten() as ValidationErrorBody["details"];
  const fields = [...new Set(Object.keys(details.fieldErrors).map((f) => FIELD_LABELS[f] ?? f))];
  const error =
    fields.length > 0
      ? `Revisa ${fields.length === 1 ? "este dato" : "estos datos"}: ${fields.join(", ")}.`
      : "Revisa los datos enviados e intenta de nuevo.";
  return { error, code: "VALIDATION_ERROR", details };
}
