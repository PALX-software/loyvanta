import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DAILY_LIMIT_MESSAGE, plazaDayStart, purchaseLimits } from "../src/lib/fraud";
import { MAX_AMOUNT_SPENT } from "../src/routes/retailer";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

const LIMIT_ENV = [
  "PURCHASE_MXN_DAILY_LIMIT_PER_STORE",
  "PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER",
  "PURCHASES_DAILY_LIMIT_PER_STORE",
  "FRAUD_ALERT_BURST_COUNT",
  "FRAUD_ALERT_BURST_WINDOW_MINUTES",
  "FRAUD_ALERT_LARGE_TICKET_MXN",
];

beforeEach(resetDb);
afterEach(() => {
  for (const name of LIMIT_ENV) delete process.env[name];
});
afterAll(() => prisma.$disconnect());

function setLimits(limits: Partial<Record<string, number>>) {
  for (const [name, value] of Object.entries(limits)) process.env[name] = String(value);
}

async function member(email = "ana@test.com") {
  const { token, userId } = await registerUser(email);
  const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return { token, userId, memberCode };
}

async function store(email = "shop@test.com", pointsPerUnit = 1) {
  const s = await createStore({ pointsPerUnit });
  return { storeId: s.id, token: await createRetailer(s.id, email) };
}

function award(token: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const req = api().post("/retailer/points/award").set(bearer(token));
  if (idempotencyKey) req.set("Idempotency-Key", idempotencyKey);
  return req.send(body);
}

const balance = async (userId: string) => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points;

describe("plazaDayStart (America/Mexico_City)", () => {
  it("starts the day at local midnight (UTC-6 today)", () => {
    expect(plazaDayStart(new Date("2026-12-23T05:59:59.999Z")).toISOString()).toBe("2026-12-22T06:00:00.000Z");
    expect(plazaDayStart(new Date("2026-12-23T06:00:00.000Z")).toISOString()).toBe("2026-12-23T06:00:00.000Z");
    expect(plazaDayStart(new Date("2026-12-23T23:30:00.000Z")).toISOString()).toBe("2026-12-23T06:00:00.000Z");
  });

  it("follows the zone database for past offsets, including a DST change day", () => {
    // Summer 2021 was UTC-5; on 2021-04-04 the clock jumped at 02:00, so midnight was still UTC-6.
    expect(plazaDayStart(new Date("2021-07-01T12:00:00Z")).toISOString()).toBe("2021-07-01T05:00:00.000Z");
    expect(plazaDayStart(new Date("2021-04-04T20:00:00Z")).toISOString()).toBe("2021-04-04T06:00:00.000Z");
  });
});

describe("daily purchase limits (/retailer/points/award)", () => {
  it("defaults never reject a single ticket the cashier can register", () => {
    const limits = purchaseLimits();
    expect(limits.storeDailyMxn).toBeGreaterThanOrEqual(MAX_AMOUNT_SPENT);
    expect(limits.plazaDailyMxn).toBeGreaterThanOrEqual(limits.storeDailyMxn);
    expect(limits).toMatchObject({ storeDailyMxn: 150_000, plazaDailyMxn: 300_000, storeDailyPurchases: 10 });
  });

  it("refuses a purchase over the member+store daily MXN limit with 409 and credits nothing", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();

    expect((await award(token, { memberCode, amountSpent: 600 })).status).toBe(200);
    const over = await award(token, { memberCode, amountSpent: 500 });
    expect(over.status).toBe(409);
    expect(over.body).toEqual({ code: "DAILY_LIMIT", error: DAILY_LIMIT_MESSAGE });

    expect(await balance(userId)).toBe(600);
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(1);
    // Exactly at the limit is still allowed (cents are compared exactly).
    expect((await award(token, { memberCode, amountSpent: 399.5 })).status).toBe(200);
    expect((await award(token, { memberCode, amountSpent: 0.5 })).status).toBe(200); // $1,000.00 exactly
    expect((await award(token, { memberCode, amountSpent: 0.5 })).status).toBe(409);

    const alerts = await prisma.fraudAlert.findMany({ where: { userId } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ storeId, kind: "STORE_DAILY_MXN", reviewedAt: null });
    expect(alerts[0].detail).toEqual({ limitMxn: 1000, spentTodayMxn: 600, attemptedMxn: 500 });
  });

  it("records one limit alert per member, store and day even if the cashier keeps retrying", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 100 });
    const { userId, memberCode } = await member();
    const { token } = await store();

    for (let i = 0; i < 3; i++) expect((await award(token, { memberCode, amountSpent: 500 })).status).toBe(409);
    expect(await prisma.fraudAlert.count({ where: { userId, kind: "STORE_DAILY_MXN" } })).toBe(1);
    expect(await balance(userId)).toBe(0);
  });

  it("applies the plaza-wide MXN limit across stores without telling the cashier which limit it was", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000, PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER: 1500 });
    const { userId, memberCode } = await member();
    const a = await store("a@test.com");
    const b = await store("b@test.com", 10);

    expect((await award(a.token, { memberCode, amountSpent: 900 })).status).toBe(200);
    // Store B has registered nothing today (under its own limit) but the plaza total would be $1,800.
    const over = await award(b.token, { memberCode, amountSpent: 900 });
    expect(over.status).toBe(409);
    expect(over.body).toEqual({ code: "DAILY_LIMIT", error: DAILY_LIMIT_MESSAGE });
    expect(over.body.error).not.toMatch(/en la plaza|en esta tienda/);
    // $600 more reaches exactly $1,500 spent; store B's rate (10 pts/MXN) does not matter.
    expect((await award(b.token, { memberCode, amountSpent: 600 })).body.pointsEarned).toBe(6000);
    expect(await balance(userId)).toBe(6900);

    const alert = await prisma.fraudAlert.findFirstOrThrow({ where: { userId } });
    expect(alert).toMatchObject({ storeId: b.storeId, kind: "PLAZA_DAILY_MXN" });
    expect(alert.detail).toEqual({ limitMxn: 1500, spentTodayMxn: 900, attemptedMxn: 900 });

    // Another member at the same stores is unaffected.
    const other = await member("luis@test.com");
    expect((await award(a.token, { memberCode: other.memberCode, amountSpent: 900 })).status).toBe(200);
  });

  it("limits the number of purchases per member and store per day", async () => {
    setLimits({ PURCHASES_DAILY_LIMIT_PER_STORE: 3 });
    const { userId, memberCode } = await member();
    const a = await store("a@test.com");
    const b = await store("b@test.com");

    for (let i = 0; i < 3; i++) expect((await award(a.token, { memberCode, amountSpent: 10 })).status).toBe(200);
    const fourth = await award(a.token, { memberCode, amountSpent: 10 });
    expect(fourth.status).toBe(409);
    expect(fourth.body).toEqual({ code: "DAILY_LIMIT", error: DAILY_LIMIT_MESSAGE });
    expect((await award(b.token, { memberCode, amountSpent: 10 })).status).toBe(200);
    expect(await balance(userId)).toBe(40);
    expect(await prisma.fraudAlert.findFirstOrThrow({ where: { userId } })).toMatchObject({
      storeId: a.storeId,
      kind: "STORE_DAILY_PURCHASES",
      detail: { limit: 3, purchasesToday: 3 },
    });
  });

  it("never exceeds the per-store MXN limit under concurrent awards", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000, PURCHASES_DAILY_LIMIT_PER_STORE: 100 });
    const { userId, memberCode } = await member();
    const { token } = await store("shop@test.com", 3);

    const results = await Promise.all(Array.from({ length: 20 }, () => award(token, { memberCode, amountSpent: 100 })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200)).toHaveLength(10);
    expect(statuses.filter((s) => s === 409)).toHaveLength(10);
    expect(await balance(userId)).toBe(3000);
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(10);
  });

  it("never exceeds the plaza MXN limit under concurrent awards from different stores", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER: 1000, PURCHASES_DAILY_LIMIT_PER_STORE: 100 });
    const { userId, memberCode } = await member();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const a = await store("a@test.com");
    const b = await store("b@test.com");

    const results = await Promise.all(
      Array.from({ length: 16 }, (_, i) => award(i % 2 ? a.token : b.token, { memberCode, amountSpent: 150 }))
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(6);
    expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    const spent = await prisma.pointsTransaction.aggregate({ where: { userId }, _sum: { amountSpent: true } });
    expect(spent._sum.amountSpent).toBe(900);
    expect(await balance(userId)).toBe(1800); // Elite 2x does not count against the MXN cap
  });

  it("counts only purchases of the current Mexico City day", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();
    const dayStart = plazaDayStart(new Date());
    const purchase = { userId, storeId, type: "EARN", description: "Compra en tienda", amountSpent: 1000, amount: 1000 };

    // Yesterday, one millisecond before local midnight: not counted.
    await prisma.pointsTransaction.create({ data: { plazaId: TEST_PLAZA_ID, ...purchase, createdAt: new Date(dayStart.getTime() - 1) } });
    expect((await award(token, { memberCode, amountSpent: 500 })).status).toBe(200);

    // Exactly at local midnight: counted, so 500 + 1000 + 1 > 1000.
    await prisma.pointsTransaction.create({ data: { plazaId: TEST_PLAZA_ID, ...purchase, createdAt: dayStart } });
    expect((await award(token, { memberCode, amountSpent: 1 })).status).toBe(409);
  });

  it("does not count check-ins or other non-purchase credits", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();
    await prisma.pointsTransaction.create({ data: { plazaId: TEST_PLAZA_ID, userId, storeId, type: "EARN", description: "Check-in", amount: 5000 } });
    expect((await award(token, { memberCode, amountSpent: 1000 })).status).toBe(200);
  });

  it("measures the cap in MXN spent, not in points after the Elite 2x", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const elite = await member();
    await prisma.user.update({ where: { id: elite.userId }, data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const { token } = await store();

    // $1,000 spent is 2,000 points for Elite: still within the $1,000 cap.
    expect((await award(token, { memberCode: elite.memberCode, amountSpent: 1000 })).body.pointsEarned).toBe(2000);
    expect((await award(token, { memberCode: elite.memberCode, amountSpent: 1 })).status).toBe(409);
    expect(await balance(elite.userId)).toBe(2000);
  });

  it("replays an Idempotency-Key retry without counting it again, even near the limit", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000, PURCHASES_DAILY_LIMIT_PER_STORE: 1 });
    const { userId, memberCode } = await member();
    const { token } = await store();

    const first = await award(token, { memberCode, amountSpent: 600 }, "retry-key-0001");
    expect(first.status).toBe(200);
    const again = await award(token, { memberCode, amountSpent: 600 }, "retry-key-0001");
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ replayed: true, pointsEarned: 600, totalPoints: 600 });
    expect(await balance(userId)).toBe(600);
    expect(await prisma.fraudAlert.count()).toBe(0);
  });

  it("replays concurrent retries of the same key instead of answering with a limit error", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const { userId, memberCode } = await member();
    const { token } = await store();

    const results = await Promise.all(
      Array.from({ length: 6 }, () => award(token, { memberCode, amountSpent: 600 }, "same-key-0001"))
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(results.filter((r) => r.body.replayed)).toHaveLength(5);
    expect(await balance(userId)).toBe(600);
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(1);
    expect(await prisma.fraudAlert.count()).toBe(0);
  });

  it("still answers 'Ticket ya registrado' for a repeated receipt near the limit", async () => {
    setLimits({ PURCHASE_MXN_DAILY_LIMIT_PER_STORE: 1000 });
    const { userId, memberCode } = await member();
    const { token } = await store();

    expect((await award(token, { memberCode, amountSpent: 600, ticketReference: "A-1" })).status).toBe(200);
    const dup = await award(token, { memberCode, amountSpent: 600, ticketReference: "A-1" });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: "Ticket ya registrado", code: "TICKET_DUPLICATE" });
    expect(await balance(userId)).toBe(600);
    expect(await prisma.fraudAlert.count()).toBe(0);
  });

  describe("with the default limits, legitimate shoppers are never rejected", () => {
    it("credits an Elite member's $30,000 ticket at 1 pt/MXN", async () => {
      const elite = await member();
      await prisma.user.update({ where: { id: elite.userId }, data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000) } });
      const { token } = await store();
      const res = await award(token, { memberCode: elite.memberCode, amountSpent: 30_000 });
      expect(res.status).toBe(200);
      expect(res.body.pointsEarned).toBe(60_000);
    });

    it("credits a $6,000 ticket at a 10 pts/MXN store, also for Elite", async () => {
      const regular = await member();
      const elite = await member("elite@test.com");
      await prisma.user.update({ where: { id: elite.userId }, data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000) } });
      const { token } = await store("shop@test.com", 10);
      expect((await award(token, { memberCode: regular.memberCode, amountSpent: 6_000 })).body.pointsEarned).toBe(60_000);
      expect((await award(token, { memberCode: elite.memberCode, amountSpent: 6_000 })).body.pointsEarned).toBe(120_000);
    });

    it("credits a single $100,000 ticket (the cashier's maximum) and a $60,000 one, Elite at 10 pts/MXN included", async () => {
      const regular = await member();
      const elite = await member("elite@test.com");
      await prisma.user.update({ where: { id: elite.userId }, data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000) } });
      const a = await store("a@test.com");
      const b = await store("b@test.com", 10);
      expect((await award(a.token, { memberCode: regular.memberCode, amountSpent: MAX_AMOUNT_SPENT })).status).toBe(200);
      expect((await award(b.token, { memberCode: regular.memberCode, amountSpent: 60_000 })).status).toBe(200);
      const big = await award(b.token, { memberCode: elite.memberCode, amountSpent: MAX_AMOUNT_SPENT });
      expect(big.status).toBe(200);
      expect(big.body.pointsEarned).toBe(2_000_000);
      expect(await balance(regular.userId)).toBe(700_000);
    });

    it("lets a shopper make several large purchases across stores in one day", async () => {
      const { userId, memberCode } = await member();
      const a = await store("a@test.com");
      const b = await store("b@test.com");
      expect((await award(a.token, { memberCode, amountSpent: 18_500 })).status).toBe(200);
      expect((await award(a.token, { memberCode, amountSpent: 12_000 })).status).toBe(200);
      expect((await award(b.token, { memberCode, amountSpent: 45_000 })).status).toBe(200);
      expect(await balance(userId)).toBe(75_500);
    });

    it("still refuses once the default MXN caps are exceeded", async () => {
      const { userId, memberCode } = await member();
      const a = await store("a@test.com");
      const b = await store("b@test.com");
      const c = await store("c@test.com");
      expect((await award(a.token, { memberCode, amountSpent: 100_000 })).status).toBe(200);
      expect((await award(a.token, { memberCode, amountSpent: 50_000 })).status).toBe(200);
      expect((await award(a.token, { memberCode, amountSpent: 1 })).status).toBe(409); // $150,000 per store
      expect((await award(b.token, { memberCode, amountSpent: 100_000 })).status).toBe(200);
      expect((await award(c.token, { memberCode, amountSpent: 50_000 })).status).toBe(200);
      expect((await award(c.token, { memberCode, amountSpent: 1 })).status).toBe(409); // $300,000 plaza
      expect(await balance(userId)).toBe(300_000);
      expect((await prisma.fraudAlert.findMany({ where: { kind: { in: ["STORE_DAILY_MXN", "PLAZA_DAILY_MXN"] } } })).map((a) => a.kind).sort())
        .toEqual(["PLAZA_DAILY_MXN", "STORE_DAILY_MXN"]);
    });
  });
});

describe("suspicious-activity alerts", () => {
  it("flags a store crediting the same member many times in a short window, once per day", async () => {
    setLimits({ FRAUD_ALERT_BURST_COUNT: 3, FRAUD_ALERT_BURST_WINDOW_MINUTES: 10 });
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();

    for (let i = 0; i < 3; i++) await award(token, { memberCode, amountSpent: 10 });
    expect(await prisma.fraudAlert.count()).toBe(0);
    await award(token, { memberCode, amountSpent: 10 });
    await award(token, { memberCode, amountSpent: 10 });

    const alerts = await prisma.fraudAlert.findMany();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ userId, storeId, kind: "BURST", detail: { purchases: 4, windowMinutes: 10, threshold: 3 } });
  });

  it("ignores purchases older than the window", async () => {
    setLimits({ FRAUD_ALERT_BURST_COUNT: 1, FRAUD_ALERT_BURST_WINDOW_MINUTES: 10 });
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();
    await prisma.pointsTransaction.create({
      data: { plazaId: TEST_PLAZA_ID, userId, storeId, type: "EARN", description: "Compra en tienda", amountSpent: 10, amount: 10, createdAt: new Date(Date.now() - 11 * 60_000) },
    });
    await award(token, { memberCode, amountSpent: 10 });
    expect(await prisma.fraudAlert.count()).toBe(0);
  });

  it("flags a single ticket above the threshold with ids and numbers only", async () => {
    const { userId, memberCode } = await member();
    const { storeId, token } = await store();

    expect((await award(token, { memberCode, amountSpent: 20_000 })).status).toBe(200);
    expect(await prisma.fraudAlert.count()).toBe(0);
    expect((await award(token, { memberCode, amountSpent: 25_000, ticketReference: "Z-9" })).status).toBe(200);

    const alert = await prisma.fraudAlert.findFirstOrThrow();
    expect(alert).toMatchObject({ userId, storeId, kind: "LARGE_TICKET" });
    expect(alert.detail).toEqual({ amountSpent: 25_000, pointsCredited: 25_000, thresholdMxn: 20_000 });
  });
});

describe("GET/PATCH /admin/fraud-alerts", () => {
  async function seedAlerts(count: number) {
    const { userId } = await member();
    const { storeId } = await store();
    const base = Date.now();
    for (let i = 0; i < count; i++) {
      await prisma.fraudAlert.create({
        data: { plazaId: TEST_PLAZA_ID, userId, storeId, kind: "BURST", detail: { n: i }, createdAt: new Date(base - i * 1000) },
      });
    }
    return { userId, storeId };
  }

  it("is only for admins", async () => {
    await seedAlerts(1);
    const memberToken = (await member("luis@test.com")).token;
    const retailerToken = (await store("other@test.com")).token;
    const alert = await prisma.fraudAlert.findFirstOrThrow();

    expect((await api().get("/admin/fraud-alerts")).status).toBe(401);
    expect((await api().get("/admin/fraud-alerts").set(bearer(memberToken))).status).toBe(403);
    expect((await api().get("/admin/fraud-alerts").set(bearer(retailerToken))).status).toBe(403);
    const patch = await api().patch(`/admin/fraud-alerts/${alert.id}`).set(bearer(retailerToken)).send({ reviewed: true });
    expect(patch.status).toBe(403);
    expect((await prisma.fraudAlert.findUniqueOrThrow({ where: { id: alert.id } })).reviewedAt).toBeNull();
  });

  it("lists open alerts newest first with pagination, without personal data", async () => {
    const { userId, storeId } = await seedAlerts(25);
    const admin = await createAdmin();

    const page1 = await api().get("/admin/fraud-alerts?pageSize=10").set(bearer(admin));
    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({ page: 1, pageSize: 10, total: 25, open: 25 });
    expect(page1.body.items).toHaveLength(10);
    expect(page1.body.items[0].detail).toEqual({ n: 0 });
    expect(page1.body.items[0]).toMatchObject({ kind: "BURST", store: { id: storeId, name: "Tienda Test" } });
    expect(Object.keys(page1.body.items[0].member).sort()).toEqual(["id", "memberCode"]);
    expect(page1.body.items[0].member.id).toBe(userId);
    expect(JSON.stringify(page1.body)).not.toContain("@test.com");

    const page3 = await api().get("/admin/fraud-alerts?pageSize=10&page=3").set(bearer(admin));
    expect(page3.body.items.map((a: { detail: { n: number } }) => a.detail.n)).toEqual([20, 21, 22, 23, 24]);

    expect((await api().get("/admin/fraud-alerts?pageSize=500").set(bearer(admin))).status).toBe(400);
    expect((await api().get("/admin/fraud-alerts?status=bogus").set(bearer(admin))).status).toBe(400);
  });

  it("marks alerts reviewed and filters by status", async () => {
    await seedAlerts(3);
    const admin = await createAdmin();
    const adminId = (await prisma.admin.findFirstOrThrow()).id;
    const [first] = await prisma.fraudAlert.findMany({ orderBy: { createdAt: "desc" } });

    const res = await api().patch(`/admin/fraud-alerts/${first.id}`).set(bearer(admin)).send({ reviewed: true });
    expect(res.status).toBe(200);
    expect(res.body.reviewedAt).toEqual(expect.any(String));
    const stored = await prisma.fraudAlert.findUniqueOrThrow({ where: { id: first.id } });
    expect(stored.reviewedById).toBe(adminId);

    // Marking it again keeps the original review time.
    await api().patch(`/admin/fraud-alerts/${first.id}`).set(bearer(admin)).send({ reviewed: true });
    expect((await prisma.fraudAlert.findUniqueOrThrow({ where: { id: first.id } })).reviewedAt).toEqual(stored.reviewedAt);

    const open = await api().get("/admin/fraud-alerts").set(bearer(admin));
    expect(open.body).toMatchObject({ total: 2, open: 2 });
    const reviewed = await api().get("/admin/fraud-alerts?status=reviewed").set(bearer(admin));
    expect(reviewed.body.items.map((a: { id: string }) => a.id)).toEqual([first.id]);
    expect((await api().get("/admin/fraud-alerts?status=all").set(bearer(admin))).body.total).toBe(3);

    const reviewedItem = reviewed.body.items[0];
    expect(reviewedItem.reviewedBy).toEqual({ id: adminId, email: "admin@test.com" });
    expect(reviewedItem.history).toEqual([{ action: "REVIEWED", at: expect.any(String), admin: { id: adminId, email: "admin@test.com" } }]);
  });

  it("keeps an audit trail when an alert is reopened and reviewed again", async () => {
    await seedAlerts(1);
    const firstAdmin = await createAdmin("first-admin@test.com");
    const secondAdmin = await createAdmin("second-admin@test.com");
    const ids = Object.fromEntries((await prisma.admin.findMany()).map((a) => [a.email, a.id]));
    const alert = await prisma.fraudAlert.findFirstOrThrow();
    const patch = (token: string, reviewed: boolean) =>
      api().patch(`/admin/fraud-alerts/${alert.id}`).set(bearer(token)).send({ reviewed });

    expect((await patch(firstAdmin, true)).status).toBe(200);
    const reopened = await patch(secondAdmin, false);
    expect(reopened.status).toBe(200);
    expect(reopened.body.reviewedAt).toBeNull();
    // Reopening an alert that is already open records nothing new.
    await patch(secondAdmin, false);

    const events = await prisma.fraudAlertEvent.findMany({ where: { alertId: alert.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => [e.action, e.adminId])).toEqual([
      ["REVIEWED", ids["first-admin@test.com"]],
      ["REOPENED", ids["second-admin@test.com"]],
    ]);

    const open = await api().get("/admin/fraud-alerts").set(bearer(firstAdmin));
    expect(open.body.items[0]).toMatchObject({ id: alert.id, reviewedAt: null, reviewedBy: null });
    expect(open.body.items[0].history.map((h: { action: string; admin: { email: string } }) => [h.action, h.admin.email])).toEqual([
      ["REOPENED", "second-admin@test.com"],
      ["REVIEWED", "first-admin@test.com"],
    ]);
    // Admins' e-mails only: never the member's.
    expect(JSON.stringify(open.body)).not.toContain("ana@test.com");

    expect((await patch(firstAdmin, true)).status).toBe(200);
    expect(await prisma.fraudAlertEvent.count({ where: { alertId: alert.id } })).toBe(3);
  });

  it("answers 404 for an unknown alert and 400 for an invalid body", async () => {
    await seedAlerts(1);
    const admin = await createAdmin();
    const alert = await prisma.fraudAlert.findFirstOrThrow();
    expect((await api().patch("/admin/fraud-alerts/nope").set(bearer(admin)).send({ reviewed: true })).status).toBe(404);
    expect((await api().patch(`/admin/fraud-alerts/${alert.id}`).set(bearer(admin)).send({ reviewed: "yes" })).status).toBe(400);
  });
});
