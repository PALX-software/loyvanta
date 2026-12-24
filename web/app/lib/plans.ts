import type { LeadPlan } from "../components/landing/leadIntent";

export type Plan = {
  id: LeadPlan;
  name: string;
  badge: string;
  description: string;
  /** Precio mensual con pago mes a mes, en MXN antes de IVA. */
  monthly: number;
  /** Total que se cobra con pago anual, en MXN antes de IVA (múltiplo de 12). */
  annualTotal: number;
  features: string[];
  highlighted?: boolean;
};

// Planes de Loyvanta Elite: los usan la página pública y los portales de quien paga. Solo
// funciones que existen hoy en el producto (server/src es la fuente de verdad).
export const PLANS: Plan[] = [
  {
    id: "BASICO",
    name: "Plan Básico",
    badge: "Por local",
    description: "Para locatarios que se suman al club de su plaza.",
    monthly: 290,
    annualTotal: 2760,
    features: [
      "Registro de compras con el código de socio",
      "Puntos por cada peso de compra, según la regla que fija tu plaza",
      "Visitas y clientes únicos de tu local",
    ],
  },
  {
    id: "PRO",
    name: "Plan Pro",
    badge: "Por local",
    description: "Para locales que quieren medir su recompra.",
    monthly: 590,
    annualTotal: 5640,
    features: [
      "Todo lo del Plan Básico",
      "Tasa de recompra de tus clientes",
      "Visitas por día de la semana",
    ],
    highlighted: true,
  },
  {
    id: "PLAZA",
    name: "Plan Plaza",
    badge: "Administración",
    description: "Para administradores de centros y plazas comerciales.",
    monthly: 1990,
    annualTotal: 19080,
    features: [
      "Alta de locales participantes y su regla de puntos",
      "Niveles automáticos de socio: Silver, Gold y Platinum",
      "Métricas de la plaza: socios, visitas por local y puntos emitidos y canjeados",
      "Horarios con más actividad en la plaza",
      "Alertas de compras atípicas para revisión",
    ],
  },
];
