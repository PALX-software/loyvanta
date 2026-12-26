import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Tenant isolation helpers (docs/adr-multitenant.md).
 *
 * scoped(req) returns a Prisma client that adds the caller's plaza to every operation on the
 * models that belong to a plaza, so a route cannot forget the filter:
 * - reads, updates, deletes, counts and aggregates get `AND: [{ plazaId }]` in `where`
 *   (findUnique/update/delete included: Prisma 5 accepts extra filters next to the unique key);
 * - creates get `plazaId` in `data` (a different value is an error);
 * - an update can never change `plazaId`.
 * Relations included from a scoped row are safe without filters: the composite foreign keys
 * (xId, plazaId) guarantee that children belong to the same plaza.
 *
 * Raw SQL ($queryRaw/$executeRaw) is NOT scoped: write `"plazaId" = ${plazaId}` by hand.
 */

// Models with their own plazaId column.
const DIRECT = new Set<string>([
  "User", "Admin", "Store", "Coupon", "UserCoupon", "CouponCode", "PointsTransaction", "Promotion",
  "PromotionRedemption", "PlazaCampaign", "CampaignInvitation", "FraudAlert", "FraudAlertEvent", "AssistantRun",
  "BusinessSubscription", "BusinessTaxProfile", "BusinessPayment", "BusinessRenewalNotice",
]);

// Models that belong to a plaza through a required relation.
const THROUGH: Record<string, (plazaId: string) => Record<string, unknown>> = {
  Retailer: (plazaId) => ({ store: { plazaId } }),
  Subscription: (plazaId) => ({ user: { plazaId } }),
  Plaza: (plazaId) => ({ id: plazaId }),
};

const WHERE_OPERATIONS = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count",
  "aggregate", "groupBy", "update", "updateMany", "delete", "deleteMany", "upsert",
]);

export class TenantScopeError extends Error {}

function filterFor(model: string, plazaId: string): Record<string, unknown> | null {
  if (DIRECT.has(model)) return { plazaId };
  const through = THROUGH[model];
  return through ? through(plazaId) : null;
}

function withFilter(where: unknown, filter: Record<string, unknown>) {
  const current = (where ?? {}) as Record<string, unknown>;
  const and = current.AND === undefined ? [] : Array.isArray(current.AND) ? current.AND : [current.AND];
  return { ...current, AND: [...and, filter] };
}

function stampData(model: string, data: unknown, plazaId: string) {
  if (!DIRECT.has(model) || !data || typeof data !== "object") return data;
  const row = data as Record<string, unknown>;
  if (row.plazaId !== undefined && row.plazaId !== plazaId) throw new TenantScopeError(`${model}: plazaId ajeno`);
  return { ...row, plazaId };
}

function guardUpdate(model: string, data: unknown, plazaId: string) {
  if (!data || typeof data !== "object") return;
  const value = (data as Record<string, unknown>).plazaId;
  if (value !== undefined && value !== plazaId) throw new TenantScopeError(`${model}: no se puede cambiar plazaId`);
  if ((data as Record<string, unknown>).plaza !== undefined) throw new TenantScopeError(`${model}: no se puede cambiar la plaza`);
}

export function tenantClient(plazaId: string) {
  if (!plazaId) throw new TenantScopeError("Falta la plaza");
  return prisma.$extends({
    name: "tenant",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const filter = filterFor(model, plazaId);
          if (!filter) return query(args);
          const a = { ...(args as Record<string, unknown>) };
          if (WHERE_OPERATIONS.has(operation)) a.where = withFilter(a.where, filter);
          if (operation === "create") a.data = stampData(model, a.data, plazaId);
          if (operation === "createMany") {
            a.data = Array.isArray(a.data) ? a.data.map((d) => stampData(model, d, plazaId)) : stampData(model, a.data, plazaId);
          }
          if (operation === "upsert") {
            a.create = stampData(model, a.create, plazaId);
            guardUpdate(model, a.update, plazaId);
          }
          if (operation === "update" || operation === "updateMany") guardUpdate(model, a.data, plazaId);
          return query(a as typeof args);
        },
      },
    },
  });
}

export type TenantClient = ReturnType<typeof tenantClient>;

// One extended client per plaza, reused across requests.
const clients = new Map<string, TenantClient>();
const MAX_CACHED = 1000;

export function tenantDb(plazaId: string): TenantClient {
  let client = clients.get(plazaId);
  if (!client) {
    if (clients.size >= MAX_CACHED) clients.delete(clients.keys().next().value as string);
    client = tenantClient(plazaId);
    clients.set(plazaId, client);
  }
  return client;
}

/** The verified plaza of an authenticated request (set by requireRole/requireAuth). */
export function plazaOf(req: { plazaId?: string }): string {
  if (!req.plazaId) throw new TenantScopeError("Petición sin plaza verificada");
  return req.plazaId;
}

/** Prisma client scoped to the caller's plaza. */
export function scoped(req: { plazaId?: string }) {
  return tenantDb(plazaOf(req));
}

/** `{ plazaId }` for queries on the global client (libraries, raw filters). */
export function inPlaza(req: { plazaId?: string }) {
  return { plazaId: plazaOf(req) };
}

