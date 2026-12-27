/** Promociones de los locatarios y campañas de la plaza, como las entrega la API. */

export type PromotionStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "SOLD_OUT" | "PAUSED" | "ENDED";
export type CampaignStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "ENDED";
export type BenefitType = "PERK" | "DISCOUNT" | "CASHBACK";

export interface Promotion {
  id: string;
  title: string;
  description: string;
  type: BenefitType;
  value: string | null;
  pointsCost: number;
  startsAt: string;
  expiresAt: string;
  maxClaims: number | null;
  minTier: "GOLD" | "PLATINUM" | null;
  status: PromotionStatus;
  /** Cupones que los socios ya obtuvieron. */
  claimed: number;
  /** Cupones ya usados en caja (solo en los listados). */
  used?: number;
}

/** Invitación de la plaza a un local, con la respuesta del locatario. */
export interface Invitation {
  id: string;
  name: string;
  description: string;
  request: string;
  startsAt: string;
  endsAt: string;
  respondBy: string;
  status: Exclude<CampaignStatus, "DRAFT">;
  answer: "INVITED" | "JOINED" | "DECLINED";
  reminded: boolean;
  canAnswer: boolean;
  promotion: { id: string; title: string; status: PromotionStatus } | null;
}

export interface PlazaCampaign {
  id: string;
  name: string;
  description: string;
  request: string;
  startsAt: string;
  endsAt: string;
  respondBy: string;
  status: CampaignStatus;
  invited: number;
  joined: number;
  pending: number;
  declined: number;
  obtained: number;
  used: number;
  points: number;
}

export const BENEFIT_TYPES: { value: BenefitType; label: string; detail: string; example: string }[] = [
  { value: "PERK", label: "Beneficio", detail: "Un producto o servicio", example: "Ej. 1 café" },
  { value: "DISCOUNT", label: "Descuento", detail: "Un porcentaje o monto", example: "Ej. 20%" },
  { value: "CASHBACK", label: "Bonificación", detail: "Un monto a favor", example: "Ej. $100" },
];

export const TIER_LABEL = { SILVER: "Silver", GOLD: "Gold", PLATINUM: "Platinum" } as const;

export const audience = (minTier: Promotion["minTier"]) =>
  minTier === "PLATINUM" ? "Solo Platinum" : minTier === "GOLD" ? "Gold y Platinum" : "Todos los socios";

export const number = (value: number) => value.toLocaleString("es-MX");

/** «1 local», «3 locales». */
export const plural = (count: number, one: string, many: string) => `${number(count)} ${count === 1 ? one : many}`;

// Las fechas son días completos en la hora de la plaza, sin importar desde dónde se escriban.
const TIME_ZONE = "America/Mexico_City";
const OFFSET = "-06:00";

/** Día (AAAA-MM-DD) de la plaza, para los campos de fecha. */
export const plazaDay = (date: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(date));
export const startOfDay = (day: string) => new Date(`${day}T00:00:00${OFFSET}`).toISOString();
export const endOfDay = (day: string) => new Date(`${day}T23:59:59${OFFSET}`).toISOString();

const format = (date: string, options: Intl.DateTimeFormatOptions) => new Date(date).toLocaleDateString("es-MX", { timeZone: TIME_ZONE, ...options });

/** «15 de enero». */
export const longDay = (date: string) => format(date, { day: "numeric", month: "long" });
export const shortDate = (date: string) => format(date, { day: "numeric", month: "short", year: "numeric" });

/** «1 dic 2026 – 15 ene 2027», sin repetir el mes ni el año. */
export function dateRange(from: string, to: string) {
  const [a, b] = [plazaDay(from), plazaDay(to)];
  if (a === b) return shortDate(to);
  const start = a.slice(0, 7) === b.slice(0, 7)
    ? format(from, { day: "numeric" })
    : format(from, { day: "numeric", month: "short", ...(a.slice(0, 4) !== b.slice(0, 4) && { year: "numeric" }) });
  return `${start} – ${shortDate(to)}`;
}

/** Semana de los resultados: «1–7 dic». Los días llegan como AAAA-MM-DD. */
export function weekLabel(from: string, to: string) {
  const [a, b] = [startOfDay(from), startOfDay(to)];
  if (from === to) return format(b, { day: "numeric", month: "short" });
  const start = from.slice(0, 7) === to.slice(0, 7) ? format(a, { day: "numeric" }) : format(a, { day: "numeric", month: "short" });
  return `${start}–${format(b, { day: "numeric", month: "short" })}`;
}
