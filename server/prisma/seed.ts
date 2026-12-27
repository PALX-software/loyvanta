import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import "dotenv/config";
import { assertLocalDatabaseUrl } from "../src/lib/databaseSafety";
import { DEMO_SUPERADMIN_TOTP_SECRET } from "./demoSecrets";
import { encryptTotpSecret } from "../src/lib/totpSecretBox";

if (process.env.NODE_ENV === "production") throw new Error("La carga de datos de demostración está desactivada en producción.");
// The web e2e suite (web/e2e) seeds its own isolated database with the same demo data.
assertLocalDatabaseUrl(process.env.DATABASE_URL, process.env.LOYVANTA_E2E === "1" ? "loyvanta_e2e" : "loyvanta");

const prisma = new PrismaClient();

// Demo plaza anchor: a real shopping-mall location in Mexico City.
const PLAZA_LAT = 19.4407;
const PLAZA_LNG = -99.2043;

function offset(metersNorth: number, metersEast: number) {
  const lat = PLAZA_LAT + metersNorth / 111320;
  const lng = PLAZA_LNG + metersEast / (111320 * Math.cos((PLAZA_LAT * Math.PI) / 180));
  return { latitude: lat, longitude: lng };
}

async function main() {
  // Alerts reference stores, members and admins: remove them first so a reseed never fails.
  await prisma.superAdminAuditLog.deleteMany();
  await prisma.superAdmin.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.businessRenewalNotice.deleteMany();
  await prisma.businessPayment.deleteMany();
  await prisma.businessTaxProfile.deleteMany();
  await prisma.businessSubscription.deleteMany();
  await prisma.assistantRun.deleteMany();
  await prisma.fraudAlertEvent.deleteMany();
  await prisma.fraudAlert.deleteMany();
  await prisma.campaignInvitation.deleteMany();
  await prisma.plazaCampaign.deleteMany();
  await prisma.promotionRedemption.deleteMany();
  await prisma.promotion.deleteMany();
  await prisma.retailer.deleteMany();
  await prisma.pointsTransaction.deleteMany();
  await prisma.userCoupon.deleteMany();
  await prisma.coupon.deleteMany();
  await prisma.store.deleteMany();
  await prisma.user.deleteMany();
  await prisma.admin.deleteMany();
  await prisma.plaza.deleteMany();

  const passwordHash = await bcrypt.hash("demo1234", 10);
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
  const validUntil = inDays(365);

  // Two demo plazas (fictitious names): each one is an isolated tenant with its own stores,
  // members and admins. The same e-mail (javier@demo.com) has one account in each plaza.
  const alameda = await prisma.plaza.create({
    data: { slug: "plaza-alameda", name: "Plaza Alameda", city: "Ciudad de México", status: "ACTIVE" },
  });
  const mirador = await prisma.plaza.create({
    data: { slug: "plaza-mirador", name: "Plaza Mirador", city: "Guadalajara", status: "ACTIVE" },
  });
  const plazaId = alameda.id;

  const user = await prisma.user.create({
    data: {
      plazaId,
      name: "Javier Domínguez",
      email: "javier@demo.com",
      passwordHash,
      memberCode: "EV-8829-XD1",
      tier: "GOLD",
      points: 12450,
      validUntil,
    },
  });

  const secondUser = await prisma.user.create({
    data: {
      plazaId,
      name: "Ana García",
      email: "ana@demo.com",
      passwordHash,
      memberCode: "EV-4471-QW2",
      tier: "SILVER",
      points: 2100,
      validUntil,
    },
  });

  await prisma.admin.create({
    data: {
      plazaId,
      name: "Administración de Plaza Alameda",
      email: "admin@demo.com",
      passwordHash,
    },
  });

  const stores = await prisma.$transaction([
    prisma.store.create({ data: { plazaId, name: "Boutique Olivo", category: "Moda", location: "Nivel 1 - L204", ...offset(20, 15) } }),
    prisma.store.create({ data: { plazaId, name: "Hogar Rincón", category: "Hogar", location: "Nivel 2 - L12", ...offset(-25, 30) } }),
    prisma.store.create({ data: { plazaId, name: "Estudio Brillo", category: "Belleza", location: "Nivel 1 - L59", ...offset(40, -20) } }),
    prisma.store.create({ data: { plazaId, name: "Taller Digital", category: "Tecnología", location: "Nivel 3 - L7", ...offset(-10, -35) } }),
    prisma.store.create({ data: { plazaId, name: "Terciopelo Moda", category: "Moda", location: "Nivel 2 - L21", ...offset(15, 45) } }),
    prisma.store.create({ data: { plazaId, name: "Panadería La Espiga", category: "Comida", location: "Nivel 1 - L3", ...offset(-30, -10) } }),
    prisma.store.create({ data: { plazaId, name: "Cine Estrella", category: "Entretenimiento", location: "Nivel 4 - Terraza", ...offset(60, 50) } }),
    prisma.store.create({ data: { plazaId, name: "Café La Ceiba", category: "Comida", location: "Nivel 1 - L15", ...offset(5, -50) } }),
    prisma.store.create({ data: { plazaId, name: "Casa Brava", category: "Moda", location: "Nivel 2 - L60", ...offset(35, 10) } }),
    prisma.store.create({ data: { plazaId, name: "Nativa Moda", category: "Moda", location: "Nivel 1 - L20", ...offset(-15, 20) } }),
    prisma.store.create({
      data: {
        plazaId,
        name: "Raíz Bienestar",
        category: "Bienestar",
        location: "Externo",
        independent: true,
        pointsPerUnit: 2,
        tagline: "Bienestar cotidiano, a tu ritmo y cerca de ti.",
        perks: "Envío a domicilio",
        // Sin reseñas: Loyvanta no tiene función de reseñas.
        rating: null,
        reviewCount: null,
        ...offset(1800, 2600),
      },
    }),
    prisma.store.create({ data: { plazaId, name: "Calzado Andante", category: "Moda", location: "Nivel 2 - L45", ...offset(-40, 5) } }),
    prisma.store.create({
      data: { plazaId, name: "Horno de Barrio", category: "Comida", location: "Nivel 1 - L8", active: false, ...offset(10, -15) },
    }),
  ]);

  const [
    boutiqueOlivo,
    hogarRincon,
    estudioBrillo,
    tallerDigital,
    ,
    ,
    ,
    cafeCeiba,
    casaBrava,
    nativaModa,
    raizBienestar,
    calzadoAndante,
  ] = stores;

  // Independent retailer (Locatario Independiente) managing its own store profile.
  const retailer = await prisma.retailer.create({
    data: {
      name: "Equipo Raíz Bienestar",
      email: "retailer@demo.com",
      passwordHash,
      storeId: raizBienestar.id,
    },
  });

  const spa = await prisma.promotion.create({
    data: {
      plazaId,
      retailerId: retailer.id,
      storeId: raizBienestar.id,
      title: "Sesión de spa con 20% de descuento",
      description: "Canjea tus puntos por una sesión de bienestar completa.",
      type: "DISCOUNT",
      value: "20%",
      pointsCost: 1500,
      maxClaims: 60,
      expiresAt: inDays(60),
    },
  });

  // Campaigns of the plaza: one is on, with the retailer in it; the other waits for its answer.
  const wellness = await prisma.plazaCampaign.create({
    data: {
      plazaId,
      name: "Mes del bienestar",
      description: "Date un respiro con beneficios de los locales de la plaza.",
      request: "Un beneficio o descuento relacionado con el bienestar.",
      startsAt: inDays(-3),
      respondBy: inDays(-4),
      endsAt: inDays(27),
    },
  });
  const nextCampaign = await prisma.plazaCampaign.create({
    data: {
      plazaId,
      name: "Aniversario de la plaza",
      description: "Celebra con nosotros y aprovecha lo que cada local preparó.",
      request: "Un descuento de al menos 15% o un beneficio sin compra mínima.",
      startsAt: inDays(15),
      respondBy: inDays(12),
      endsAt: inDays(30),
    },
  });
  await prisma.campaignInvitation.createMany({
    data: [
      { plazaId, campaignId: wellness.id, storeId: raizBienestar.id, status: "JOINED", promotionId: spa.id, respondedAt: inDays(-5) },
      { plazaId, campaignId: nextCampaign.id, storeId: raizBienestar.id },
    ],
  });

  const coupons = await prisma.$transaction([
    prisma.coupon.create({
      data: {
        plazaId,
        title: "20% de descuento",
        description: "En la nueva colección",
        type: "DISCOUNT",
        value: "20%",
        storeId: casaBrava.id,
        expiresAt: inDays(2),
      },
    }),
    prisma.coupon.create({
      data: {
        plazaId,
        title: "Café de cortesía",
        description: "Por compras de $50",
        type: "PERK",
        value: "1 café",
        storeId: cafeCeiba.id,
        expiresAt: inDays(15),
      },
    }),
    prisma.coupon.create({
      data: {
        plazaId,
        title: "$50 de descuento",
        description: "En compras desde $500 en Nativa Moda",
        type: "DISCOUNT",
        value: "$50",
        storeId: nativaModa.id,
        expiresAt: inDays(30),
      },
    }),
    prisma.coupon.create({
      data: {
        plazaId,
        title: "10% en tu siguiente compra",
        description: "Descuento en tu siguiente compra en Calzado Andante",
        type: "DISCOUNT",
        value: "10%",
        storeId: calzadoAndante.id,
        expiresAt: inDays(90),
      },
    }),
    prisma.coupon.create({
      data: {
        plazaId,
        title: "Postre de cortesía",
        description: "Con tu bebida en Café La Ceiba",
        type: "PERK",
        value: "1 postre",
        storeId: cafeCeiba.id,
        expiresAt: inDays(90),
      },
    }),
  ]);

  for (const coupon of coupons) {
    await prisma.userCoupon.create({
      data: { plazaId, userId: user.id, couponId: coupon.id, status: "ACTIVE" },
    });
  }

  // Catalog rewards: not yet assigned to any user, unlocked once a member reaches pointsCost.
  await prisma.coupon.createMany({
    data: [
      {
        plazaId,
        title: "Bebida de cortesía",
        description: "Elige una bebida de la carta de Raíz Bienestar.",
        type: "PERK",
        value: "1 bebida",
        storeId: raizBienestar.id,
        pointsCost: 500,
        expiresAt: inDays(30),
      },
      {
        plazaId,
        title: "Cena para dos en la terraza",
        description: "Experiencia gastronómica en la terraza de la plaza.",
        type: "PERK",
        value: "1 cena",
        pointsCost: 13600,
        expiresAt: inDays(90),
      },
      {
        plazaId,
        title: "Cupón de $100",
        description: "Para usar en cualquier tienda participante de la plaza.",
        type: "CASHBACK",
        value: "$100",
        pointsCost: 17450,
        expiresAt: inDays(90),
      },
    ],
  });

  const oneYearAgo = new Date();
  oneYearAgo.setDate(oneYearAgo.getDate() - 350);

  await prisma.pointsTransaction.createMany({
    data: [
      {
        plazaId,
        userId: user.id,
        amount: 1200,
        type: "EARN",
        description: "Bono de bienvenida",
        createdAt: oneYearAgo,
      },
      { plazaId, userId: user.id, amount: 320, type: "EARN", description: "Check-in en el estacionamiento" },
      { plazaId, userId: user.id, amount: 150, type: "EARN", description: "Compra en Nativa Moda", storeId: nativaModa.id, amountSpent: 150 },
      { plazaId, userId: user.id, amount: -800, type: "REDEEM", description: "Canje de cupón" },
      { plazaId, userId: user.id, amount: 90, type: "EARN", description: "Visita a la plaza" },
      { plazaId, userId: user.id, amount: 60, type: "EARN", description: "Visita a Boutique Olivo", storeId: boutiqueOlivo.id, amountSpent: 60 },
      { plazaId, userId: user.id, amount: 40, type: "EARN", description: "Visita a Hogar Rincón", storeId: hogarRincon.id, amountSpent: 40 },
      { plazaId, userId: user.id, amount: 80, type: "EARN", description: "Visita a Raíz Bienestar", storeId: raizBienestar.id, amountSpent: 40 },
      { plazaId, userId: secondUser.id, amount: 100, type: "EARN", description: "Visita a Estudio Brillo", storeId: estudioBrillo.id },
      { plazaId, userId: secondUser.id, amount: 70, type: "EARN", description: "Visita a Taller Digital", storeId: tallerDigital.id },
      { plazaId, userId: secondUser.id, amount: 55, type: "EARN", description: "Visita a Raíz Bienestar", storeId: raizBienestar.id },
      { plazaId, userId: secondUser.id, amount: -200, type: "REDEEM", description: "Canje de cupón" },
      { plazaId, userId: user.id, amount: 15, type: "EARN", description: "Visita a Calzado Andante", storeId: calzadoAndante.id },
    ],
  });

  // Spread a few extra check-ins across peak hours (12:00 and 18:00) for the traffic chart.
  const today = new Date();
  const atHour = (h: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, 15);
  await prisma.pointsTransaction.createMany({
    data: [
      { plazaId, userId: user.id, amount: 20, type: "EARN", description: "Check-in mediodía", storeId: boutiqueOlivo.id, createdAt: atHour(12) },
      { plazaId, userId: secondUser.id, amount: 20, type: "EARN", description: "Check-in mediodía", storeId: nativaModa.id, createdAt: atHour(12) },
      { plazaId, userId: user.id, amount: 25, type: "EARN", description: "Check-in tarde", storeId: tallerDigital.id, createdAt: atHour(18) },
      { plazaId, userId: secondUser.id, amount: 25, type: "EARN", description: "Check-in tarde", storeId: estudioBrillo.id, createdAt: atHour(18) },
      { plazaId, userId: user.id, amount: 10, type: "EARN", description: "Check-in mañana", storeId: hogarRincon.id, createdAt: atHour(9) },
      { plazaId, userId: secondUser.id, amount: 10, type: "EARN", description: "Check-in tarde-noche", storeId: casaBrava.id, createdAt: atHour(20) },
    ],
  });

  // ---------- Plaza Mirador: a second, smaller plaza to show the isolation ----------
  const miradorStores = await prisma.$transaction([
    prisma.store.create({ data: { plazaId: mirador.id, name: "Librería Cardinal", category: "Libros", location: "Nivel 1 - L5", ...offset(-900, 400) } }),
    prisma.store.create({ data: { plazaId: mirador.id, name: "Cocina Lumbre", category: "Comida", location: "Nivel 2 - L18", ...offset(-920, 430) } }),
    prisma.store.create({ data: { plazaId: mirador.id, name: "Óptica Clara", category: "Salud", location: "Nivel 1 - L9", ...offset(-880, 380) } }),
  ]);
  const [libreriaCardinal, cocinaLumbre] = miradorStores;
  await prisma.admin.create({
    data: { plazaId: mirador.id, name: "Administración de Plaza Mirador", email: "admin.mirador@demo.com", passwordHash },
  });
  const miradorRetailer = await prisma.retailer.create({
    data: { name: "Equipo Librería Cardinal", email: "comercio.mirador@demo.com", passwordHash, storeId: libreriaCardinal.id },
  });
  // Same e-mail as in Plaza Alameda: a separate account with its own balance.
  const javierMirador = await prisma.user.create({
    data: { plazaId: mirador.id, name: "Javier Domínguez", email: "javier@demo.com", passwordHash, memberCode: "EV-5310-MR3", tier: "SILVER", points: 640, validUntil },
  });
  const lucia = await prisma.user.create({
    data: { plazaId: mirador.id, name: "Lucía Herrera", email: "lucia@demo.com", passwordHash, memberCode: "EV-6620-LH4", tier: "SILVER", points: 300, validUntil },
  });
  await prisma.promotion.create({
    data: {
      plazaId: mirador.id,
      retailerId: miradorRetailer.id,
      storeId: libreriaCardinal.id,
      title: "Separador de piel de cortesía",
      description: "Canjea tus puntos por un separador hecho a mano.",
      pointsCost: 400,
      expiresAt: inDays(45),
    },
  });
  await prisma.coupon.create({
    data: {
      plazaId: mirador.id,
      title: "Postre de la casa",
      description: "Con tu comida en Cocina Lumbre.",
      type: "PERK",
      value: "1 postre",
      storeId: cocinaLumbre.id,
      pointsCost: 350,
      expiresAt: inDays(60),
    },
  });
  await prisma.pointsTransaction.createMany({
    data: [
      { plazaId: mirador.id, userId: javierMirador.id, amount: 640, type: "EARN", description: "Compra en Librería Cardinal", storeId: libreriaCardinal.id, amountSpent: 640 },
      { plazaId: mirador.id, userId: lucia.id, amount: 300, type: "EARN", description: "Compra en Cocina Lumbre", storeId: cocinaLumbre.id, amountSpent: 300 },
    ],
  });

  // Platform superadmin for local demos and the e2e suite only (never in production: this
  // script refuses to run there). The TOTP secret is public on purpose: demo data.
  await prisma.superAdmin.create({
    data: {
      name: "Operación de la plataforma",
      email: "superadmin@demo.com",
      passwordHash: await bcrypt.hash("demo-superadmin-1234", 10),
      mustChangePassword: false,
      totpSecret: encryptTotpSecret(DEMO_SUPERADMIN_TOTP_SECRET),
      totpEnabledAt: new Date(),
    },
  });

  console.log("Datos de demostración cargados:");
  console.log("  Plazas: plaza-alameda (Plaza Alameda) y plaza-mirador (Plaza Mirador)");
  console.log(`  Socio (Plaza Alameda y Plaza Mirador, cuentas separadas): ${user.email} / demo1234`);
  console.log(`  Administración: admin@demo.com (Alameda) y admin.mirador@demo.com (Mirador) / demo1234`);
  console.log(`  Comercio: retailer@demo.com (Alameda) y comercio.mirador@demo.com (Mirador) / demo1234`);
  console.log(`  Superadministración: superadmin@demo.com / demo-superadmin-1234 (TOTP con el secreto de demoSecrets.ts)`);
  console.log(`  Tiendas: ${stores.length} en Plaza Alameda y ${miradorStores.length} en Plaza Mirador`);
  console.log(`  Cupones: ${coupons.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
