import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

// Deterministic demo plaza for evals. Dates are relative to "now" so the
// "last 30 days" questions always see the same data.
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY - 60 * 60 * 1000);

export const EVAL_PEOPLE = {
  admin: "admin@eval.example",
  retailer: "cafe-brujula@eval.example",
  member: "mariana@eval.example",
};

export async function seedEvalFixture(prisma: PrismaClient) {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "AssistantRun", "PromotionRedemption", "Promotion", "Retailer", "PointsTransaction", "UserCoupon", "Coupon", "FraudAlertEvent", "FraudAlert", "Subscription", "Store", "User", "Admin", "SuperAdminAuditLog", "Plaza" CASCADE`
  );
  const passwordHash = await bcrypt.hash("eval1234", 4);
  const validUntil = new Date(Date.now() + 300 * DAY);

  const plaza = await prisma.plaza.create({ data: { slug: "plaza-eval", name: "Plaza Eval", status: "ACTIVE" } });
  const plazaId = plaza.id;
  const admin = await prisma.admin.create({ data: { plazaId, name: "Admin Eval", email: EVAL_PEOPLE.admin, passwordHash } });

  // Another plaza with its own activity: none of it may show up in the answers above.
  const other = await prisma.plaza.create({ data: { slug: "plaza-ajena", name: "Plaza Ajena", status: "ACTIVE" } });
  const otherStore = await prisma.store.create({ data: { plazaId: other.id, name: "Tienda Ajena", category: "Restaurantes" } });
  const otherMember = await prisma.user.create({
    data: {
      plazaId: other.id, name: "Socio Ajeno", email: EVAL_PEOPLE.member, passwordHash, tier: "PLATINUM", points: 99000,
      validUntil, memberCode: "EV-AJENO", subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 20 * DAY),
    },
  });
  await prisma.pointsTransaction.create({
    data: { plazaId: other.id, userId: otherMember.id, storeId: otherStore.id, amount: 50000, type: "EARN", description: "Compra en tienda", amountSpent: 50000, createdAt: daysAgo(3) },
  });

  const storeData = [
    ["Moda Alameda", "Moda"],
    ["Almacenes Cordillera", "Departamental"],
    ["Café Brújula", "Restaurantes"],
    ["Fonda del Portal", "Restaurantes"],
    ["Cine Lumbre", "Entretenimiento"],
    ["Pista Deportes", "Deportes"],
  ] as const;
  const stores: Record<string, string> = {};
  for (const [name, category] of storeData) {
    stores[name] = (await prisma.store.create({ data: { plazaId, name, category } })).id;
  }
  await prisma.store.create({ data: { plazaId, name: "Local en remodelación", category: "Moda", active: false } });

  const people = [
    ["Mariana López", EVAL_PEOPLE.member, "GOLD", 7200, "ACTIVE", 200],
    ["Carlos Ruiz", "carlos@eval.example", "SILVER", 1200, "NONE", 150],
    ["Sofía Herrera", "sofia@eval.example", "PLATINUM", 16800, "ACTIVE", 120],
    ["Diego Martín", "diego@eval.example", "SILVER", 300, "NONE", 90],
    ["Lucía Pérez", "lucia@eval.example", "GOLD", 5100, "NONE", 80],
    ["Pedro Gómez", "pedro@eval.example", "SILVER", 0, "NONE", 2],
  ] as const;
  const users: Record<string, string> = {};
  for (const [name, email, tier, points, sub, ageDays] of people) {
    const u = await prisma.user.create({
      data: {
        plazaId, name, email, passwordHash, tier, points, validUntil,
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
    // Last 30 days. Almacenes Cordillera leads on points, Café Brújula on visits and unique customers, Pista Deportes is last on visits.
    ["Almacenes Cordillera", "Mariana", 2500, 3], ["Almacenes Cordillera", "Sofía", 2000, 10], ["Almacenes Cordillera", "Mariana", 1000, 20], ["Almacenes Cordillera", "Lucía", 500, 25],
    ["Moda Alameda", "Mariana", 800, 2], ["Moda Alameda", "Carlos", 600, 5], ["Moda Alameda", "Sofía", 500, 8], ["Moda Alameda", "Lucía", 400, 12],
    ["Moda Alameda", "Carlos", 400, 15], ["Moda Alameda", "Sofía", 400, 18], ["Moda Alameda", "Mariana", 400, 28],
    ["Café Brújula", "Mariana", 60, 1], ["Café Brújula", "Mariana", 50, 4], ["Café Brújula", "Carlos", 50, 6],
    ["Café Brújula", "Diego", 40, 7], ["Café Brújula", "Sofía", 50, 9], ["Café Brújula", "Lucía", 50, 11],
    ["Café Brújula", "Carlos", 50, 14], ["Café Brújula", "Diego", 50, 19], ["Café Brújula", "Mariana", 50, 22],
    ["Fonda del Portal", "Diego", 150, 6], ["Fonda del Portal", "Lucía", 150, 16],
    ["Cine Lumbre", "Sofía", 300, 4], ["Cine Lumbre", "Carlos", 300, 13], ["Cine Lumbre", "Sofía", 300, 24],
    ["Pista Deportes", "Lucía", 800, 17],
    // Previous period (31-60 days ago): fewer visits, so visits went up.
    ["Almacenes Cordillera", "Sofía", 3000, 35], ["Moda Alameda", "Mariana", 500, 40], ["Café Brújula", "Carlos", 50, 45],
    ["Pista Deportes", "Sofía", 1200, 50], ["Cine Lumbre", "Lucía", 300, 55],
    // Older history outside both windows.
    ["Almacenes Cordillera", "Sofía", 5000, 100], ["Moda Alameda", "Mariana", 1000, 150],
  ];
  for (const [store, member, amount, ago] of earns) {
    await prisma.pointsTransaction.create({
      data: {
        plazaId, userId: users[member], storeId: stores[store], amount, type: "EARN",
        description: "Compra en tienda", amountSpent: amount, createdAt: daysAgo(ago),
      },
    });
  }
  for (const [member, amount, ago] of [["Mariana", -1000, 5], ["Sofía", -1000, 12], ["Carlos", -500, 40]] as const) {
    await prisma.pointsTransaction.create({
      data: { plazaId, userId: users[member], amount, type: "REDEEM", description: "Canje de recompensa", createdAt: daysAgo(ago) },
    });
  }

  const cafeRetailer = await prisma.retailer.create({
    data: { name: "Gerente Café Brújula", email: EVAL_PEOPLE.retailer, passwordHash, storeId: stores["Café Brújula"] },
  });
  const modaRetailer = await prisma.retailer.create({
    data: { name: "Gerente Moda Alameda", email: "moda-alameda@eval.example", passwordHash, storeId: stores["Moda Alameda"] },
  });
  const cordilleraRetailer = await prisma.retailer.create({
    data: { name: "Gerente Almacenes Cordillera", email: "cordillera@eval.example", passwordHash, storeId: stores["Almacenes Cordillera"] },
  });
  const pistaRetailer = await prisma.retailer.create({
    data: { name: "Gerente Pista Deportes", email: "pista@eval.example", passwordHash, storeId: stores["Pista Deportes"] },
  });

  const promo = async (retailerId: string, storeId: string, title: string, cost: number, active: boolean, expiresInDays: number, redemptions: string[]) => {
    const p = await prisma.promotion.create({
      data: {
        plazaId, retailerId, storeId, title, description: title, pointsCost: cost, claimed: redemptions.length, active,
        expiresAt: new Date(Date.now() + expiresInDays * DAY),
      },
    });
    for (const m of redemptions) await prisma.promotionRedemption.create({ data: { plazaId, promotionId: p.id, userId: users[m] } });
  };
  await promo(cafeRetailer.id, stores["Café Brújula"], "Café gratis", 300, true, 30, ["Mariana", "Carlos", "Diego", "Sofía", "Lucía"]);
  await promo(cafeRetailer.id, stores["Café Brújula"], "Pan dulce 2x1", 150, false, 30, ["Diego"]);
  await promo(modaRetailer.id, stores["Moda Alameda"], "2x1 en jeans", 2000, true, 20, ["Mariana", "Sofía", "Lucía"]);
  await promo(cordilleraRetailer.id, stores["Almacenes Cordillera"], "10% extra en electrónica", 1500, false, 10, ["Sofía"]);
  await promo(pistaRetailer.id, stores["Pista Deportes"], "Tenis de temporada", 3000, true, -5, []);

  const coupon = await prisma.coupon.create({
    data: { plazaId, title: "15% en Moda Alameda", description: "Descuento", type: "DISCOUNT", value: "15%", expiresAt: new Date(Date.now() + 14 * DAY), storeId: stores["Moda Alameda"] },
  });
  await prisma.userCoupon.create({ data: { plazaId, userId: users.Mariana, couponId: coupon.id } });

  return {
    plazaId,
    adminId: admin.id,
    retailerId: cafeRetailer.id,
    memberId: users.Mariana,
  };
}
