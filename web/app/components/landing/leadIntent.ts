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
