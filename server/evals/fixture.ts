import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

// Deterministic demo plaza for evals. Dates are relative to "now" so the
// "last 30 days" questions always see the same data.
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY - 60 * 60 * 1000);

export const EVAL_PEOPLE = {
  admin: "admin@eval.mx",
  retailer: "starbucks@eval.mx",
  member: "mariana@eval.mx",
};

export async function seedEvalFixture(prisma: PrismaClient) {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "AssistantRun", "PromotionRedemption", "Promotion", "Retailer", "PointsTransaction", "UserCoupon", "Coupon", "Store", "User", "Plaza", "Admin" CASCADE`
  );
  const passwordHash = await bcrypt.hash("eval1234", 4);
  const validUntil = new Date(Date.now() + 300 * DAY);

  const admin = await prisma.admin.create({ data: { name: "Admin Eval", email: EVAL_PEOPLE.admin, passwordHash } });

  const storeData = [
    ["Zara", "Moda"],
    ["Liverpool", "Departamental"],
    ["Starbucks", "Restaurantes"],
    ["Sanborns", "Restaurantes"],
    ["Cinépolis", "Entretenimiento"],
    ["Nike", "Deportes"],
  ] as const;
  const stores: Record<string, string> = {};
  for (const [name, category] of storeData) {
    stores[name] = (await prisma.store.create({ data: { name, category } })).id;
  }
  await prisma.store.create({ data: { name: "Local en remodelación", category: "Moda", active: false } });

  const people = [
    ["Mariana López", EVAL_PEOPLE.member, "GOLD", 7200, "ACTIVE", 200],
    ["Carlos Ruiz", "carlos@eval.mx", "SILVER", 1200, "NONE", 150],
    ["Sofía Herrera", "sofia@eval.mx", "PLATINUM", 16800, "ACTIVE", 120],
    ["Diego Martín", "diego@eval.mx", "SILVER", 300, "NONE", 90],
    ["Lucía Pérez", "lucia@eval.mx", "GOLD", 5100, "NONE", 80],
    ["Pedro Gómez", "pedro@eval.mx", "SILVER", 0, "NONE", 2],
  ] as const;
  const users: Record<string, string> = {};
  for (const [name, email, tier, points, sub, ageDays] of people) {
    const u = await prisma.user.create({
      data: {
        name, email, passwordHash, tier, points, validUntil,
        memberCode: `EV-${email.slice(0, 4).toUpperCase()}`,
        subscriptionStatus: sub,
        // Elite needs a paid-through date that has not passed.
        ...(sub === "ACTIVE" ? { subscriptionRenewsAt: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000) } : {}),
        memberSince: daysAgo(ageDays),
        createdAt: daysAgo(ageDays),
      },
    });
    users[name.split(" ")[0]] = u.id;
  }

  // [store, member, points, daysAgo]
  const earns: [string, string, number, number][] = [
    // Last 30 days. Liverpool leads on points, Starbucks on visits and unique customers, Nike is last on visits.
    ["Liverpool", "Mariana", 2500, 3], ["Liverpool", "Sofía", 2000, 10], ["Liverpool", "Mariana", 1000, 20], ["Liverpool", "Lucía", 500, 25],
    ["Zara", "Mariana", 800, 2], ["Zara", "Carlos", 600, 5], ["Zara", "Sofía", 500, 8], ["Zara", "Lucía", 400, 12],
    ["Zara", "Carlos", 400, 15], ["Zara", "Sofía", 400, 18], ["Zara", "Mariana", 400, 28],
    ["Starbucks", "Mariana", 60, 1], ["Starbucks", "Mariana", 50, 4], ["Starbucks", "Carlos", 50, 6],
    ["Starbucks", "Diego", 40, 7], ["Starbucks", "Sofía", 50, 9], ["Starbucks", "Lucía", 50, 11],
    ["Starbucks", "Carlos", 50, 14], ["Starbucks", "Diego", 50, 19], ["Starbucks", "Mariana", 50, 22],
    ["Sanborns", "Diego", 150, 6], ["Sanborns", "Lucía", 150, 16],
    ["Cinépolis", "Sofía", 300, 4], ["Cinépolis", "Carlos", 300, 13], ["Cinépolis", "Sofía", 300, 24],
    ["Nike", "Lucía", 800, 17],
    // Previous period (31-60 days ago): fewer visits, so visits went up.
    ["Liverpool", "Sofía", 3000, 35], ["Zara", "Mariana", 500, 40], ["Starbucks", "Carlos", 50, 45],
    ["Nike", "Sofía", 1200, 50], ["Cinépolis", "Lucía", 300, 55],
    // Older history outside both windows.
    ["Liverpool", "Sofía", 5000, 100], ["Zara", "Mariana", 1000, 150],
  ];
  for (const [store, member, amount, ago] of earns) {
    await prisma.pointsTransaction.create({
      data: {
        userId: users[member], storeId: stores[store], amount, type: "EARN",
        description: "Compra en tienda", amountSpent: amount, createdAt: daysAgo(ago),
      },
    });
  }
  for (const [member, amount, ago] of [["Mariana", -1000, 5], ["Sofía", -1000, 12], ["Carlos", -500, 40]] as const) {
    await prisma.pointsTransaction.create({
      data: { userId: users[member], amount, type: "REDEEM", description: "Canje de recompensa", createdAt: daysAgo(ago) },
    });
  }

  const starbucksRetailer = await prisma.retailer.create({
    data: { name: "Gerente Starbucks", email: EVAL_PEOPLE.retailer, passwordHash, storeId: stores.Starbucks },
  });
  const zaraRetailer = await prisma.retailer.create({
    data: { name: "Gerente Zara", email: "zara@eval.mx", passwordHash, storeId: stores.Zara },
  });
  const liverpoolRetailer = await prisma.retailer.create({
    data: { name: "Gerente Liverpool", email: "liverpool@eval.mx", passwordHash, storeId: stores.Liverpool },
  });
  const nikeRetailer = await prisma.retailer.create({
    data: { name: "Gerente Nike", email: "nike@eval.mx", passwordHash, storeId: stores.Nike },
  });

  const promo = async (retailerId: string, storeId: string, title: string, cost: number, active: boolean, expiresInDays: number, redemptions: string[]) => {
    const p = await prisma.promotion.create({
      data: {
        retailerId, storeId, title, description: title, pointsCost: cost, active,
        expiresAt: new Date(Date.now() + expiresInDays * DAY),
      },
    });
    for (const m of redemptions) await prisma.promotionRedemption.create({ data: { promotionId: p.id, userId: users[m] } });
  };
  await promo(starbucksRetailer.id, stores.Starbucks, "Café gratis", 300, true, 30, ["Mariana", "Carlos", "Diego", "Sofía", "Lucía"]);
  await promo(starbucksRetailer.id, stores.Starbucks, "Pan dulce 2x1", 150, false, 30, ["Diego"]);
  await promo(zaraRetailer.id, stores.Zara, "2x1 en jeans", 2000, true, 20, ["Mariana", "Sofía", "Lucía"]);
  await promo(liverpoolRetailer.id, stores.Liverpool, "10% extra en electrónica", 1500, false, 10, ["Sofía"]);
  await promo(nikeRetailer.id, stores.Nike, "Tenis de temporada", 3000, true, -5, []);

  const coupon = await prisma.coupon.create({
    data: { title: "15% en Zara", description: "Descuento", type: "DISCOUNT", value: "15%", expiresAt: new Date(Date.now() + 14 * DAY), storeId: stores.Zara },
  });
  await prisma.userCoupon.create({ data: { userId: users.Mariana, couponId: coupon.id } });

  return {
    adminId: admin.id,
    retailerId: starbucksRetailer.id,
    memberId: users.Mariana,
  };
}
