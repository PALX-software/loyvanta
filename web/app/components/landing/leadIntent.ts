// Comunicación entre los botones de la landing y el formulario de #contacto: un botón
// puede preseleccionar el rol o el plan antes de llevar al visitante al formulario.

export const LEAD_ROLES = [
  { value: "PLAZA_ADMIN", label: "Administro una plaza comercial" },
  { value: "RETAILER", label: "Tengo un local en una plaza" },
  { value: "OTHER", label: "Otro" },
] as const;

export const LEAD_PLANS = [
  { value: "BASICO", label: "Plan Básico" },
  { value: "PRO", label: "Plan Pro" },
  { value: "PLAZA", label: "Plan Plaza" },
] as const;

export type LeadRole = (typeof LEAD_ROLES)[number]["value"];
export type LeadPlan = (typeof LEAD_PLANS)[number]["value"];
export type LeadIntent = { role?: LeadRole; plan?: LeadPlan };

export const LEAD_INTENT_EVENT = "loyvanta:lead-intent";

export function announceLeadIntent(intent: LeadIntent) {
  window.dispatchEvent(new CustomEvent<LeadIntent>(LEAD_INTENT_EVENT, { detail: intent }));
}

/** Igual que el servidor (server/src/routes/publicLeads.ts): caracteres de teléfono y al menos 7 dígitos. */
export const MIN_PHONE_DIGITS = 7;
export function isValidPhone(value: string): boolean {
  const v = value.trim();
  return /^[0-9+ ()-]{7,40}$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= MIN_PHONE_DIGITS;
}
