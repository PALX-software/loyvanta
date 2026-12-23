import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import "dotenv/config";
import { assertLocalDatabaseUrl } from "../src/lib/databaseSafety";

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
  await prisma.fraudAlertEvent.deleteMany();
  await prisma.fraudAlert.deleteMany();
  await prisma.promotionRedemption.deleteMany();
  await prisma.promotion.deleteMany();
  await prisma.retailer.deleteMany();
  await prisma.pointsTransaction.deleteMany();
  await prisma.userCoupon.deleteMany();
  await prisma.coupon.deleteMany();
  await prisma.store.deleteMany();
  await prisma.user.deleteMany();
  await prisma.plaza.deleteMany();
  await prisma.admin.deleteMany();

  const passwordHash = await bcrypt.hash("demo1234", 10);
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
  const validUntil = inDays(365);

  const user = await prisma.user.create({
    data: {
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
      name: "Administración de la Plaza",
      email: "admin@demo.com",
      passwordHash,
    },
  });

  const stores = await prisma.$transaction([
    prisma.store.create({ data: { name: "Boutique Olivo", category: "Moda", location: "Nivel 1 - L204", ...offset(20, 15) } }),
    prisma.store.create({ data: { name: "Hogar Rincón", category: "Hogar", location: "Nivel 2 - L12", ...offset(-25, 30) } }),
    prisma.store.create({ data: { name: "Estudio Brillo", category: "Belleza", location: "Nivel 1 - L59", ...offset(40, -20) } }),
    prisma.store.create({ data: { name: "Taller Digital", category: "Tecnología", location: "Nivel 3 - L7", ...offset(-10, -35) } }),
    prisma.store.create({ data: { name: "Terciopelo Moda", category: "Moda", location: "Nivel 2 - L21", ...offset(15, 45) } }),
    prisma.store.create({ data: { name: "Panadería La Espiga", category: "Comida", location: "Nivel 1 - L3", ...offset(-30, -10) } }),
    prisma.store.create({ data: { name: "Cine Estrella", category: "Entretenimiento", location: "Nivel 4 - Terraza", ...offset(60, 50) } }),
    prisma.store.create({ data: { name: "Café La Ceiba", category: "Comida", location: "Nivel 1 - L15", ...offset(5, -50) } }),
    prisma.store.create({ data: { name: "Casa Brava", category: "Moda", location: "Nivel 2 - L60", ...offset(35, 10) } }),
    prisma.store.create({ data: { name: "Nativa Moda", category: "Moda", location: "Nivel 1 - L20", ...offset(-15, 20) } }),
    prisma.store.create({
      data: {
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
    prisma.store.create({ data: { name: "Calzado Andante", category: "Moda", location: "Nivel 2 - L45", ...offset(-40, 5) } }),
    prisma.store.create({
      data: { name: "Horno de Barrio", category: "Comida", location: "Nivel 1 - L8", active: false, ...offset(10, -15) },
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

  await prisma.promotion.create({
    data: {
      retailerId: retailer.id,
      storeId: raizBienestar.id,
      title: "Sesión de spa con 20% de descuento",
      description: "Canjea tus puntos por una sesión de bienestar completa.",
      pointsCost: 1500,
      expiresAt: inDays(60),
    },
  });

  const coupons = await prisma.$transaction([
    prisma.coupon.create({
      data: {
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
      data: { userId: user.id, couponId: coupon.id, status: "ACTIVE" },
    });
  }

  // Catalog rewards: not yet assigned to any user, unlocked once a member reaches pointsCost.
  await prisma.coupon.createMany({
    data: [
      {
        title: "Bebida de cortesía",
        description: "Elige una bebida de la carta de Raíz Bienestar.",
        type: "PERK",
        value: "1 bebida",
        storeId: raizBienestar.id,
        pointsCost: 500,
        expiresAt: inDays(30),
      },
      {
        title: "Cena para dos en Terraza Mirador",
        description: "Experiencia gastronómica en el mirador de la plaza.",
        type: "PERK",
        value: "1 cena",
        pointsCost: 13600,
        expiresAt: inDays(90),
      },
      {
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
        userId: user.id,
        amount: 1200,
        type: "EARN",
        description: "Bono de bienvenida",
        createdAt: oneYearAgo,
      },
      { userId: user.id, amount: 320, type: "EARN", description: "Check-in en el estacionamiento" },
      { userId: user.id, amount: 150, type: "EARN", description: "Compra en Nativa Moda", storeId: nativaModa.id, amountSpent: 150 },
      { userId: user.id, amount: -800, type: "REDEEM", description: "Canje de cupón" },
      { userId: user.id, amount: 90, type: "EARN", description: "Visita a la plaza" },
      { userId: user.id, amount: 60, type: "EARN", description: "Visita a Boutique Olivo", storeId: boutiqueOlivo.id, amountSpent: 60 },
      { userId: user.id, amount: 40, type: "EARN", description: "Visita a Hogar Rincón", storeId: hogarRincon.id, amountSpent: 40 },
      { userId: user.id, amount: 80, type: "EARN", description: "Visita a Raíz Bienestar", storeId: raizBienestar.id, amountSpent: 40 },
      { userId: secondUser.id, amount: 100, type: "EARN", description: "Visita a Estudio Brillo", storeId: estudioBrillo.id },
      { userId: secondUser.id, amount: 70, type: "EARN", description: "Visita a Taller Digital", storeId: tallerDigital.id },
      { userId: secondUser.id, amount: 55, type: "EARN", description: "Visita a Raíz Bienestar", storeId: raizBienestar.id },
      { userId: secondUser.id, amount: -200, type: "REDEEM", description: "Canje de cupón" },
      { userId: user.id, amount: 15, type: "EARN", description: "Visita a Calzado Andante", storeId: calzadoAndante.id },
    ],
  });

  // Spread a few extra check-ins across peak hours (12:00 and 18:00) for the traffic chart.
  const today = new Date();
  const atHour = (h: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, 15);
  await prisma.pointsTransaction.createMany({
    data: [
      { userId: user.id, amount: 20, type: "EARN", description: "Check-in mediodía", storeId: boutiqueOlivo.id, createdAt: atHour(12) },
      { userId: secondUser.id, amount: 20, type: "EARN", description: "Check-in mediodía", storeId: nativaModa.id, createdAt: atHour(12) },
      { userId: user.id, amount: 25, type: "EARN", description: "Check-in tarde", storeId: tallerDigital.id, createdAt: atHour(18) },
      { userId: secondUser.id, amount: 25, type: "EARN", description: "Check-in tarde", storeId: estudioBrillo.id, createdAt: atHour(18) },
      { userId: user.id, amount: 10, type: "EARN", description: "Check-in mañana", storeId: hogarRincon.id, createdAt: atHour(9) },
      { userId: secondUser.id, amount: 10, type: "EARN", description: "Check-in tarde-noche", storeId: casaBrava.id, createdAt: atHour(20) },
    ],
  });

  console.log("Datos de demostración cargados:");
  console.log(`  Usuario: ${user.email} / demo1234`);
  console.log(`  Administración: admin@demo.com / demo1234`);
  console.log(`  Comercio: retailer@demo.com / demo1234`);
  console.log(`  Tiendas: ${stores.length}`);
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
