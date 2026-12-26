import Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { hasProFeatures } from "../lib/businessBilling";
import { OPEN_ACCOUNT } from "../lib/memberAccount";
import { prisma } from "../lib/prisma";
import { availablePromotion, promotionStatus } from "../lib/campaigns";
import { tenantDb } from "../lib/tenant";
import { nextTierInfo } from "../lib/tiers";
import { Role, Tier } from "../types";
import { knowledgeBase } from "./rag";

// Who is asking. Always taken from the verified login token, never from the model,
// so a prompt can't make a tool read another member's or another store's data.
// plazaId is the caller's verified plaza: every tool reads only that plaza's data
// (tenantDb(ctx.plazaId), and "plazaId" = ... in raw SQL).
export interface ToolContext {
  role: Role;
  actorId: string;
  plazaId: string;
}

export interface Source {
  id: string;
  title: string;
}

export interface ToolOutput {
  data: unknown;
  sources?: Source[];
}

interface ToolDef<S extends z.ZodTypeAny> {
  name: string;
  description: string;
  roles: Role[];
  schema: S;
  jsonSchema: Record<string, unknown>;
  run: (ctx: ToolContext, input: z.infer<S>) => Promise<ToolOutput>;
}

function defineTool<S extends z.ZodTypeAny>(def: ToolDef<S>) {
  return def;
}

const POINTS_PER_MXN = 10;
const TIMEZONE = "America/Mexico_City";
/** Calendar day (YYYY-MM-DD) in the plaza's time zone: a promotion ends at local end of day. */
const plazaDate = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(date);
const PROMOTION_STATUS_LABEL = {
  DRAFT: "borrador", SCHEDULED: "programada", ACTIVE: "activa", SOLD_OUT: "agotada", PAUSED: "pausada", ENDED: "terminada",
} as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const periodSchema = z.number().int().min(1).max(365);
const periodJson = {
  type: "integer",
  description: "Días hacia atrás desde hoy (1-365). Ej.: 7 = última semana, 30 = último mes.",
};

function periodRange(days: number) {
  const end = new Date();
  const start = new Date(end.getTime() - days * DAY_MS);
  const prevStart = new Date(start.getTime() - days * DAY_MS);
  return { start, end, prevStart };
}

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
const change = (current: number, previous: number) =>
  previous === 0 ? null : round(((current - previous) / previous) * 100);

async function earnStats(ctx: ToolContext, where: Prisma.PointsTransactionWhereInput) {
  const db = tenantDb(ctx.plazaId);
  const [agg, customers] = await Promise.all([
    db.pointsTransaction.aggregate({ where: { ...where, type: "EARN" }, _sum: { amount: true }, _count: true }),
    db.pointsTransaction.groupBy({ by: ["userId"], where: { ...where, type: "EARN" }, _count: true }),
  ]);
  return {
    visits: agg._count,
    pointsIssued: agg._sum.amount ?? 0,
    uniqueCustomers: customers.length,
    repeatCustomers: customers.filter((c) => c._count > 1).length,
  };
}

async function retailerStore(ctx: ToolContext) {
  const retailer = await tenantDb(ctx.plazaId).retailer.findUniqueOrThrow({ where: { id: ctx.actorId }, include: { store: true } });
  return retailer.store;
}

// ---------- All roles ----------

const searchKnowledgeBase = defineTool({
  name: "search_knowledge_base",
  description:
    "Busca en la documentación oficial del programa Loyvanta: niveles, cómo se ganan y se canjean los puntos, check-in, " +
    "planes Loyvanta Elite para locatarios y plazas, cupones, promociones, guías de los paneles y preguntas frecuentes. " +
    "Úsala para cualquier pregunta sobre reglas o funcionamiento del programa. Devuelve pasajes con su fuente.",
  roles: ["user", "admin", "retailer"],
  schema: z.object({ query: z.string().min(2).max(300) }),
  jsonSchema: {
    type: "object",
    properties: { query: { type: "string", description: "Consulta en español con las palabras clave." } },
    required: ["query"],
    additionalProperties: false,
  },
  async run(ctx, { query }) {
    const results = knowledgeBase().search(query, ctx.role, 3);
    return {
      data: results.length
        ? results.map((r) => ({ source: r.title, section: r.heading, text: r.text }))
        : { message: "No se encontró información en la documentación." },
      sources: results.map((r) => ({ id: r.docId, title: r.title })),
    };
  },
});

// ---------- Member ----------

const getMyWalletSummary = defineTool({
  name: "get_my_wallet_summary",
  description:
    "Resumen de la cuenta del socio que pregunta: puntos, nivel, puntos para el siguiente nivel " +
    "y cupones activos.",
  roles: ["user"],
  schema: z.object({}),
  jsonSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const db = tenantDb(ctx.plazaId);
    const user = await db.user.findUniqueOrThrow({ where: { id: ctx.actorId } });
    const coupons = await db.userCoupon.findMany({
      where: { userId: user.id, status: "ACTIVE", coupon: { expiresAt: { gt: new Date() } } },
      include: { coupon: { include: { store: true } } },
      orderBy: { coupon: { expiresAt: "asc" } },
    });
    const { nextTier, pointsToNext } = nextTierInfo(user.points, user.tier as Tier);
    return {
      data: {
        points: user.points,
        pointsValueMxn: round(user.points / POINTS_PER_MXN, 0),
        tier: user.tier,
        nextTier,
        pointsToNextTier: Math.max(pointsToNext, 0),
        memberSince: user.memberSince.toISOString().slice(0, 10),
        activeCoupons: coupons.map((c) => ({
          title: c.coupon.title,
          store: c.coupon.store?.name ?? null,
          expiresAt: plazaDate(c.coupon.expiresAt),
        })),
      },
    };
  },
});

const getMyRecentActivity = defineTool({
  name: "get_my_recent_activity",
  description: "Movimientos de puntos del socio que pregunta en un periodo: totales ganados/canjeados y últimos movimientos.",
  roles: ["user"],
  schema: z.object({ period_days: periodSchema }),
  jsonSchema: { type: "object", properties: { period_days: periodJson }, required: ["period_days"], additionalProperties: false },
  async run(ctx, { period_days }) {
    const { start } = periodRange(period_days);
    const txs = await tenantDb(ctx.plazaId).pointsTransaction.findMany({
      where: { userId: ctx.actorId, createdAt: { gte: start } },
      include: { store: true },
      orderBy: { createdAt: "desc" },
    });
    const earned = txs.filter((t) => t.type === "EARN").reduce((s, t) => s + t.amount, 0);
    const redeemed = txs.filter((t) => t.type === "REDEEM").reduce((s, t) => s + Math.abs(t.amount), 0);
    return {
      data: {
        periodDays: period_days,
        transactions: txs.length,
        pointsEarned: earned,
        pointsRedeemed: redeemed,
        latest: txs.slice(0, 10).map((t) => ({
          date: t.createdAt.toISOString().slice(0, 10),
          type: t.type,
          points: t.amount,
          store: t.store?.name ?? null,
          description: t.description,
        })),
      },
    };
  },
});

// ---------- Retailer ----------

const getMyStorePerformance = defineTool({
  name: "get_my_store_performance",
  description:
    "Desempeño de la tienda del locatario que pregunta en un periodo, comparado con el periodo anterior: visitas, " +
    "clientes únicos y puntos otorgados. Con Plan Pro, también clientes recurrentes y visitas por día de la semana.",
  roles: ["retailer"],
  schema: z.object({ period_days: periodSchema }),
  jsonSchema: { type: "object", properties: { period_days: periodJson }, required: ["period_days"], additionalProperties: false },
  async run(ctx, { period_days }) {
    const store = await retailerStore(ctx);
    const { start, end, prevStart } = periodRange(period_days);
    const [pro, current, previous, byWeekday] = await Promise.all([
      hasProFeatures(ctx.plazaId, store.id),
      earnStats(ctx, { storeId: store.id, createdAt: { gte: start, lt: end } }),
      earnStats(ctx, { storeId: store.id, createdAt: { gte: prevStart, lt: start } }),
      prisma.$queryRaw<{ weekday: number; visits: number }[]>`
        SELECT EXTRACT(DOW FROM "createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TIMEZONE})::int AS weekday,
               count(*)::int AS visits
        FROM "PointsTransaction"
        WHERE "plazaId" = ${ctx.plazaId} AND "storeId" = ${store.id} AND type = 'EARN' AND "createdAt" >= ${start}
        GROUP BY 1 ORDER BY 1`,
    ]);
    const days = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
    const visible = ({ repeatCustomers, ...basic }: typeof current) => (pro ? { ...basic, repeatCustomers } : basic);
    return {
      data: {
        store: store.name,
        periodDays: period_days,
        current: visible(current),
        previousPeriod: visible(previous),
        changePct: {
          visits: change(current.visits, previous.visits),
          pointsIssued: change(current.pointsIssued, previous.pointsIssued),
          uniqueCustomers: change(current.uniqueCustomers, previous.uniqueCustomers),
        },
        ...(pro
          ? {
              repeatRatePct: current.uniqueCustomers ? round((current.repeatCustomers / current.uniqueCustomers) * 100) : 0,
              visitsByWeekday: byWeekday.map((r) => ({ day: days[r.weekday], visits: r.visits })),
            }
          : { notIncluded: "Los clientes recurrentes y las visitas por día de la semana son del Plan Pro, y este local no lo tiene activo. No los calcules ni los estimes a partir de otros periodos." }),
      },
    };
  },
});

const getMyPromotions = defineTool({
  name: "get_my_promotions",
  description: "Promociones de la tienda del locatario que pregunta, con estado, costo en puntos, vencimiento y canjes.",
  roles: ["retailer"],
  schema: z.object({}),
  jsonSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const promotions = await tenantDb(ctx.plazaId).promotion.findMany({
      where: { retailerId: ctx.actorId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return {
      data: promotions.map((p) => ({
        title: p.title,
        pointsCost: p.pointsCost,
        status: PROMOTION_STATUS_LABEL[promotionStatus(p)],
        startsAt: plazaDate(p.startsAt),
        expiresAt: plazaDate(p.expiresAt),
        couponLimit: p.maxClaims,
        redemptions: p.claimed,
      })),
    };
  },
});

// ---------- Plaza admin ----------

const getPlazaOverview = defineTool({
  name: "get_plaza_overview",
  description:
    "KPIs de toda la plaza en un periodo, comparados con el periodo anterior: socios totales y nuevos, tiendas " +
    "activas, visitas, puntos emitidos y canjeados, tasa de conversión y valor en MXN.",
  roles: ["admin"],
  schema: z.object({ period_days: periodSchema }),
  jsonSchema: { type: "object", properties: { period_days: periodJson }, required: ["period_days"], additionalProperties: false },
  async run(ctx, { period_days }) {
    const db = tenantDb(ctx.plazaId);
    const { start, end, prevStart } = periodRange(period_days);
    const redeemed = (gte: Date, lt: Date) =>
      db.pointsTransaction.aggregate({ where: { type: "REDEEM", createdAt: { gte, lt } }, _sum: { amount: true } });
    const [members, newMembers, prevNewMembers, stores, activeStores, current, previous, red, prevRed] =
      await Promise.all([
        db.user.count({ where: OPEN_ACCOUNT }),
        db.user.count({ where: { ...OPEN_ACCOUNT, createdAt: { gte: start, lt: end } } }),
        db.user.count({ where: { ...OPEN_ACCOUNT, createdAt: { gte: prevStart, lt: start } } }),
        db.store.count(),
        db.store.count({ where: { active: true } }),
        earnStats(ctx, { createdAt: { gte: start, lt: end } }),
        earnStats(ctx, { createdAt: { gte: prevStart, lt: start } }),
        redeemed(start, end),
        redeemed(prevStart, start),
      ]);
    const pointsRedeemed = Math.abs(red._sum.amount ?? 0);
    return {
      data: {
        periodDays: period_days,
        totalMembers: members,
        newMembers,
        newMembersChangePct: change(newMembers, prevNewMembers),
        stores: { total: stores, active: activeStores },
        visits: current.visits,
        visitsChangePct: change(current.visits, previous.visits),
        activeMembers: current.uniqueCustomers,
        pointsIssued: current.pointsIssued,
        pointsIssuedChangePct: change(current.pointsIssued, previous.pointsIssued),
        pointsIssuedValueMxn: round(current.pointsIssued / POINTS_PER_MXN, 0),
        pointsRedeemed,
        pointsRedeemedPrevious: Math.abs(prevRed._sum.amount ?? 0),
        conversionRatePct: current.pointsIssued ? round((pointsRedeemed / current.pointsIssued) * 100) : 0,
      },
    };
  },
});

const getStoreRanking = defineTool({
  name: "get_store_ranking",
  description:
    "Ranking de tiendas de la plaza en un periodo por puntos otorgados, visitas o clientes únicos. " +
    "Opcionalmente filtra por categoría (ej. Moda, Restaurantes). Usa order 'asc' para ver las de menor desempeño.",
  roles: ["admin"],
  schema: z.object({
    period_days: periodSchema,
    metric: z.enum(["points", "visits", "unique_customers"]),
    order: z.enum(["desc", "asc"]),
    limit: z.number().int().min(1).max(20),
    category: z.string().max(60),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      period_days: periodJson,
      metric: { type: "string", enum: ["points", "visits", "unique_customers"] },
      order: { type: "string", enum: ["desc", "asc"], description: "desc = mejores primero, asc = peores primero" },
      limit: { type: "integer", description: "Cuántas tiendas devolver (1-20)." },
      category: { type: "string", description: "Categoría exacta, o cadena vacía \"\" para todas." },
    },
    required: ["period_days", "metric", "order", "limit", "category"],
    additionalProperties: false,
  },
  async run(ctx, { period_days, metric, order, limit, category }) {
    const { start } = periodRange(period_days);
    const stores = await tenantDb(ctx.plazaId).store.findMany({
      where: { active: true, ...(category ? { category: { equals: category, mode: "insensitive" } } : {}) },
      select: { id: true, name: true, category: true },
    });
    const rows = await prisma.$queryRaw<{ storeId: string; visits: number; points: number; customers: number }[]>`
      SELECT "storeId", count(*)::int AS visits, coalesce(sum(amount), 0)::int AS points,
             count(DISTINCT "userId")::int AS customers
      FROM "PointsTransaction"
      WHERE "plazaId" = ${ctx.plazaId} AND type = 'EARN' AND "storeId" IS NOT NULL AND "createdAt" >= ${start}
      GROUP BY "storeId"`;
    const byStore = new Map(rows.map((r) => [r.storeId, r]));
    const key = { points: "points", visits: "visits", unique_customers: "customers" } as const;
    const ranked = stores
      .map((s) => {
        const r = byStore.get(s.id);
        return {
          store: s.name,
          category: s.category,
          pointsIssued: r?.points ?? 0,
          visits: r?.visits ?? 0,
          uniqueCustomers: r?.customers ?? 0,
          _sort: r?.[key[metric]] ?? 0,
        };
      })
      .sort((a, b) => (order === "desc" ? b._sort - a._sort : a._sort - b._sort))
      .slice(0, limit)
      .map(({ _sort, ...rest }, i) => ({ rank: i + 1, ...rest }));
    return { data: { periodDays: period_days, metric, order, category: category || "todas", storesConsidered: stores.length, ranking: ranked } };
  },
});

const getTierDistribution = defineTool({
  name: "get_tier_distribution",
  description: "Cuántos socios hay en cada nivel (Silver, Gold, Platinum).",
  roles: ["admin"],
  schema: z.object({}),
  jsonSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  async run(ctx) {
    const db = tenantDb(ctx.plazaId);
    const [groups, total] = await Promise.all([
      db.user.groupBy({ by: ["tier"], where: OPEN_ACCOUNT, _count: true }),
      db.user.count({ where: OPEN_ACCOUNT }),
    ]);
    const counts = Object.fromEntries(groups.map((g) => [g.tier, g._count]));
    const tiers = ["SILVER", "GOLD", "PLATINUM"].map((tier) => ({
      tier,
      members: counts[tier] ?? 0,
      pct: total ? round(((counts[tier] ?? 0) / total) * 100) : 0,
    }));
    return { data: { totalMembers: total, tiers } };
  },
});

const getActivityTrend = defineTool({
  name: "get_activity_trend",
  description: "Serie de tiempo de visitas, puntos otorgados y socios activos de la plaza, por día o por semana.",
  roles: ["admin"],
  schema: z.object({ period_days: periodSchema, granularity: z.enum(["day", "week"]) }),
  jsonSchema: {
    type: "object",
    properties: { period_days: periodJson, granularity: { type: "string", enum: ["day", "week"] } },
    required: ["period_days", "granularity"],
    additionalProperties: false,
  },
  async run(ctx, { period_days, granularity }) {
    const { start } = periodRange(period_days);
    const rows = await prisma.$queryRaw<{ bucket: Date; visits: number; points: number; members: number }[]>`
      SELECT date_trunc(${granularity}, "createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TIMEZONE}) AS bucket,
             count(*)::int AS visits, coalesce(sum(amount), 0)::int AS points,
             count(DISTINCT "userId")::int AS members
      FROM "PointsTransaction"
      WHERE "plazaId" = ${ctx.plazaId} AND type = 'EARN' AND "createdAt" >= ${start}
      GROUP BY 1 ORDER BY 1`;
    return {
      data: {
        periodDays: period_days,
        granularity,
        series: rows.map((r) => ({
          period: r.bucket.toISOString().slice(0, 10),
          visits: r.visits,
          pointsIssued: r.points,
          activeMembers: r.members,
        })),
      },
    };
  },
});

const getPromotionPerformance = defineTool({
  name: "get_promotion_performance",
  description: "Promociones de todas las tiendas ordenadas por número de canjes, con su tienda, estado y costo en puntos.",
  roles: ["admin"],
  schema: z.object({ limit: z.number().int().min(1).max(20), only_active: z.boolean() }),
  jsonSchema: {
    type: "object",
    properties: { limit: { type: "integer", description: "1-20" }, only_active: { type: "boolean" } },
    required: ["limit", "only_active"],
    additionalProperties: false,
  },
  async run(ctx, { limit, only_active }) {
    const promotions = await tenantDb(ctx.plazaId).promotion.findMany({
      where: only_active ? availablePromotion() : { draft: false },
      include: { store: { select: { name: true, active: true } } },
      orderBy: [{ claimed: "desc" }, { id: "asc" }],
      take: limit,
    });
    return {
      data: promotions.map((p) => ({
        title: p.title,
        store: p.store.name,
        pointsCost: p.pointsCost,
        active: p.store.active && promotionStatus(p) === "ACTIVE",
        expiresAt: plazaDate(p.expiresAt),
        redemptions: p.claimed,
      })),
    };
  },
});

const ALL_TOOLS = [
  searchKnowledgeBase,
  getMyWalletSummary,
  getMyRecentActivity,
  getMyStorePerformance,
  getMyPromotions,
  getPlazaOverview,
  getStoreRanking,
  getTierDistribution,
  getActivityTrend,
  getPromotionPerformance,
];

type AnyTool = (typeof ALL_TOOLS)[number];

export function toolsForRole(role: Role): AnyTool[] {
  return ALL_TOOLS.filter((t) => t.roles.includes(role));
}

// Tool definitions sent to the model, in a fixed order so the prompt cache stays valid.
export function toolDefinitions(role: Role): Anthropic.Beta.BetaTool[] {
  return toolsForRole(role).map((t) => ({
    name: t.name,
    description: t.description,
    strict: true,
    input_schema: t.jsonSchema as Anthropic.Beta.BetaTool.InputSchema,
  }));
}

export async function runTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolOutput> {
  const tool = toolsForRole(ctx.role).find((t) => t.name === name);
  if (!tool) throw new ToolError(`Herramienta no disponible para este usuario: ${name}`);
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) throw new ToolError(`Parámetros inválidos: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  // Each tool narrows its own input type; the union here is safe because we matched by name.
  return (tool.run as (c: ToolContext, i: unknown) => Promise<ToolOutput>)(ctx, parsed.data);
}

export class ToolError extends Error {}
