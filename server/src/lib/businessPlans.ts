// Planes de Loyvanta Elite que contratan los locatarios (por local) y las plazas. Precios antes
// de IVA, los mismos de la página pública (web/app/components/landing/Pricing.tsx) y de
// server/knowledge/loyvanta-elite.md. Todo se calcula en centavos enteros.
import { ELITE_IVA_PERCENT } from "./elitePrice";

export type BusinessPlanId = "BASICO" | "PRO" | "PLAZA";
export type BillingPeriod = "MONTHLY" | "ANNUAL";

export const PLAN_NAMES: Record<BusinessPlanId, string> = { BASICO: "Plan Básico", PRO: "Plan Pro", PLAZA: "Plan Plaza" };
export const PERIOD_MONTHS: Record<BillingPeriod, number> = { MONTHLY: 1, ANNUAL: 12 };

const BASE_CENTS: Record<BusinessPlanId, Record<BillingPeriod, number>> = {
  BASICO: { MONTHLY: 29_000, ANNUAL: 276_000 },
  PRO: { MONTHLY: 59_000, ANNUAL: 564_000 },
  PLAZA: { MONTHLY: 199_000, ANNUAL: 1_908_000 },
};

/** Total que se cobra en cada periodo, con IVA. */
export function planTotalCents(plan: BusinessPlanId, period: BillingPeriod): number {
  return Math.round((BASE_CENTS[plan][period] * (100 + ELITE_IVA_PERCENT)) / 100);
}

/** Precios en pesos para las pantallas. */
export function planPrices(plan: BusinessPlanId) {
  const price = (period: BillingPeriod) => ({
    base: BASE_CENTS[plan][period] / 100,
    total: planTotalCents(plan, period) / 100,
  });
  return { id: plan, name: PLAN_NAMES[plan], monthly: price("MONTHLY"), annual: price("ANNUAL") };
}
