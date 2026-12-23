import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { plazaWeekdayAndHour } from "../src/lib/fraud";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

// The API runs in UTC (Cloudflare Containers); the plaza lives in America/Mexico_City (UTC-6).
const originalTz = process.env.TZ;
beforeEach(async () => {
  process.env.TZ = "UTC";
  await resetDb();
});
afterEach(() => { process.env.TZ = originalTz; });
afterAll(() => prisma.$disconnect());

async function earnAt(storeId: string, userId: string, iso: string) {
  await prisma.pointsTransaction.create({
    data: { plazaId: TEST_PLAZA_ID, userId, storeId, amount: 10, type: "EARN", description: "Compra", amountSpent: 100, createdAt: new Date(iso) },
  });
}

describe("plazaWeekdayAndHour", () => {
  it("uses Mexico City time, not the server's", () => {
    // Monday 02:00 UTC is Sunday 20:00 in Mexico City.
    expect(plazaWeekdayAndHour(new Date("2026-12-21T02:00:00Z"))).toEqual({ weekday: 0, hour: 20 });
    expect(plazaWeekdayAndHour(new Date("2026-12-21T06:00:00Z"))).toEqual({ weekday: 1, hour: 0 });
    expect(plazaWeekdayAndHour(new Date("2026-12-26T23:30:00Z"))).toEqual({ weekday: 6, hour: 17 });
  });
});

describe("GET /retailer/analytics weeklyVisits", () => {
  it("covers Monday to Sunday in the plaza's time zone", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    const { userId } = await registerUser();
    await earnAt(store.id, userId, "2026-12-21T02:00:00Z"); // Sunday 20:00 in CDMX (Monday in UTC)
    await earnAt(store.id, userId, "2026-12-26T18:00:00Z"); // Saturday 12:00
    await earnAt(store.id, userId, "2026-12-22T15:00:00Z"); // Tuesday 09:00

    const res = await api().get("/retailer/analytics").set(bearer(token)).expect(200);
    expect(res.body.weeklyVisits).toEqual([
      { day: "LUN", visits: 0 },
      { day: "MAR", visits: 1 },
      { day: "MIÉ", visits: 0 },
      { day: "JUE", visits: 0 },
      { day: "VIE", visits: 0 },
      { day: "SÁB", visits: 1 },
      { day: "DOM", visits: 1 },
    ]);
  });
});

describe("GET /admin/metrics hourlyTraffic", () => {
  it("counts each visit at the plaza's local hour", async () => {
    const store = await createStore();
    const { userId } = await registerUser();
    const token = await createAdmin();
    await earnAt(store.id, userId, "2026-12-21T02:00:00Z"); // 20:00 in CDMX
    await earnAt(store.id, userId, "2026-12-21T16:30:00Z"); // 10:30 in CDMX

    const res = await api().get("/admin/metrics").set(bearer(token)).expect(200);
    const byHour = Object.fromEntries(res.body.hourlyTraffic.map((t: { hour: number; visits: number }) => [t.hour, t.visits]));
    expect(res.body.hourlyTraffic).toHaveLength(24);
    expect(byHour[20]).toBe(1);
    expect(byHour[10]).toBe(1);
    expect(byHour[2]).toBe(0);
    expect(byHour[16]).toBe(0);
  });
});
