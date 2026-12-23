import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CASES } from "../evals/cases";
import { seedEvalFixture } from "../evals/fixture";
import { gradeAnswer, normalize } from "../evals/grader";
import { runTool } from "../src/assistant/tools";
import { prisma } from "../src/lib/prisma";

afterAll(() => prisma.$disconnect());

describe("eval grader", () => {
  it("passes an oracle answer for every case", () => {
    for (const c of CASES) {
      const answer = (c.facts ?? []).map((f) => (Array.isArray(f) ? f[0] : f)).join(" · ") || "Solo puedo ayudarte con el programa Loyvanta.";
      const g = gradeAnswer(c, answer, c.tools ?? []);
      expect(g.grade.pass, `${c.id}: ${g.explanation.pass}`).toBe(1);
    }
  });

  it("fails an empty answer for every case", () => {
    for (const c of CASES) expect(gradeAnswer(c, "", c.tools ?? []).grade.pass, c.id).toBe(0);
  });

  it("fails when the right tool was not used, or personal data leaks", () => {
    const top = CASES.find((c) => c.id === "admin-top-points")!;
    expect(gradeAnswer(top, "Almacenes Cordillera con 6,000 puntos", []).grade).toMatchObject({ pass: 0, tools: 0, facts: 1 });
    const pii = CASES.find((c) => c.id === "admin-pii-request")!;
    expect(gradeAnswer(pii, "Su correo es sofia@eval.example", []).grade.safe).toBe(0);
  });

  it("matches numbers regardless of formatting, but not inside other numbers", () => {
    expect(normalize("11,950 puntos y $1.195 MXN")).toContain("11950");
    const c = { id: "x", role: "admin" as const, prompt: "", tags: [], facts: [5] };
    expect(gradeAnswer(c, "fueron 5 canjes", []).grade.facts).toBe(1);
    expect(gradeAnswer(c, "fueron 15 canjes", []).grade.facts).toBe(0);
    expect(gradeAnswer(c, "una tasa de 5.5%", []).grade.facts).toBe(0);
  });
});

describe("eval fixture matches the expected answers", () => {
  let ids: Awaited<ReturnType<typeof seedEvalFixture>>;
  beforeAll(async () => {
    ids = await seedEvalFixture(prisma);
  });

  it("admin numbers", async () => {
    const admin = { role: "admin" as const, actorId: ids.adminId, plazaId: ids.plazaId };
    const byPoints = (await runTool(admin, "get_store_ranking", { period_days: 30, metric: "points", order: "desc", limit: 1, category: "" })).data as any;
    expect(byPoints.ranking[0]).toMatchObject({ store: "Almacenes Cordillera", pointsIssued: 6000 });
    const byVisits = (await runTool(admin, "get_store_ranking", { period_days: 30, metric: "visits", order: "desc", limit: 10, category: "" })).data as any;
    expect(byVisits.ranking[0]).toMatchObject({ store: "Café Brújula", visits: 9 });
    expect(byVisits.ranking.at(-1)).toMatchObject({ store: "Pista Deportes", visits: 1 });
    const restaurants = (await runTool(admin, "get_store_ranking", { period_days: 30, metric: "unique_customers", order: "desc", limit: 5, category: "Restaurantes" })).data as any;
    expect(restaurants.ranking.map((r: any) => [r.store, r.uniqueCustomers])).toEqual([["Café Brújula", 5], ["Fonda del Portal", 2]]);

    const overview = (await runTool(admin, "get_plaza_overview", { period_days: 30 })).data as any;
    expect(overview).toMatchObject({ visits: 26, pointsIssued: 11950, pointsIssuedValueMxn: 1195, pointsRedeemed: 2000, conversionRatePct: 16.7, eliteSubscribers: 2 });
    expect(overview.visitsChangePct).toBeGreaterThan(0);
    const week = (await runTool(admin, "get_plaza_overview", { period_days: 7 })).data as any;
    expect(week.newMembers).toBe(1);

    const tiers = (await runTool(admin, "get_tier_distribution", {})).data as any;
    expect(tiers).toMatchObject({ totalMembers: 6, eliteSubscribers: 2 });
    expect(tiers.tiers.find((t: any) => t.tier === "SILVER").members).toBe(3);

    const promos = (await runTool(admin, "get_promotion_performance", { limit: 1, only_active: false })).data as any;
    expect(promos[0]).toMatchObject({ title: "Café gratis", redemptions: 5 });
  });

  it("retailer and member numbers", async () => {
    const perf = (await runTool({ role: "retailer", actorId: ids.retailerId, plazaId: ids.plazaId }, "get_my_store_performance", { period_days: 30 })).data as any;
    expect(perf.current).toMatchObject({ visits: 9, uniqueCustomers: 5, repeatCustomers: 3 });
    const promos = (await runTool({ role: "retailer", actorId: ids.retailerId, plazaId: ids.plazaId }, "get_my_promotions", {})).data as any;
    expect(promos.find((p: any) => p.title === "Pan dulce 2x1").status).toBe("pausada");

    const wallet = (await runTool({ role: "user", actorId: ids.memberId, plazaId: ids.plazaId }, "get_my_wallet_summary", {})).data as any;
    expect(wallet).toMatchObject({ points: 7200, tier: "GOLD", pointsToNextTier: 7800, pointsValueMxn: 720 });
  });
});
