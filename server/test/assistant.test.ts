import Anthropic from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessagesClient, runAgent } from "../src/assistant/agent";
import { setAssistantClientForTests } from "../src/assistant/client";
import { costUsd } from "../src/assistant/pricing";
import { knowledgeBase } from "../src/assistant/rag";
import { runTool, toolDefinitions } from "../src/assistant/tools";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterEach(() => setAssistantClientForTests(null));
afterAll(() => prisma.$disconnect());

type Block = Anthropic.Beta.BetaContentBlock;

// Scripted model: returns the given responses in order and records every request.
function fakeModel(script: { content: Block[]; stop: Anthropic.Beta.BetaStopReason }[]) {
  const requests: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const client: MessagesClient = {
    beta: {
      messages: {
        async create(params) {
          requests.push(structuredClone(params));
          const next = script[requests.length - 1];
          if (!next) throw new Error("Fake model ran out of scripted responses");
          return {
            id: `msg_${requests.length}`,
            type: "message",
            role: "assistant",
            model: "claude-opus-5-5",
            content: next.content,
            stop_reason: next.stop,
            usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 },
          } as unknown as Anthropic.Beta.BetaMessage;
        },
      },
    },
  };
  return { client, requests };
}

const toolUse = (name: string, input: object, id = `tu_${name}`) =>
  ({ type: "tool_use", id, name, input }) as unknown as Block;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as unknown as Block;

async function seedActivity() {
  const a = await createStore({ latitude: 1, longitude: 1 });
  const b = await prisma.store.create({ data: { plazaId: TEST_PLAZA_ID, name: "Café Central", category: "Restaurantes" } });
  const { userId: u1 } = await registerUser("ana@test.com");
  const { userId: u2 } = await registerUser("luis@test.com");
  const tx = (userId: string, storeId: string, amount: number) =>
    prisma.pointsTransaction.create({ data: { plazaId: TEST_PLAZA_ID, userId, storeId, amount, type: "EARN", description: "Compra en tienda" } });
  await tx(u1, a.id, 500);
  await tx(u1, a.id, 300);
  await tx(u2, a.id, 200);
  await tx(u2, b.id, 50);
  return { a, b, u1, u2 };
}

describe("knowledge base retrieval", () => {
  it("finds the tier rules for a tier question", () => {
    const [top] = knowledgeBase().search("¿Cuántos puntos necesito para llegar a Gold?", "user");
    expect(top.docId).toBe("tiers");
  });

  it("tells members that Loyvanta costs them nothing and never shows them the plans", () => {
    for (const question of ["cuánto cuesta loyvanta elite al mes", "¿tengo que pagar algo?"]) {
      const results = knowledgeBase().search(question, "user", 10);
      expect(results[0]).toMatchObject({ docId: "faq", heading: "¿Cuánto cuesta Loyvanta? ¿Tengo que pagar algo?" });
      expect(results.every((r) => r.docId !== "elite")).toBe(true);
    }
  });

  it("finds the plan prices for retailers and admins", () => {
    for (const role of ["retailer", "admin"] as const) {
      for (const question of ["¿Cuánto cuesta el Plan Plaza de Loyvanta Elite?", "¿Cuánto cuesta Loyvanta Elite?", "precio de los planes"]) {
        // El asistente solo recibe los tres primeros pasajes.
        const results = knowledgeBase().search(question, role, 3);
        expect(results.some((r) => r.docId === "elite" && r.text.includes("$1,990 MXN + IVA")), `${role}: ${question}`).toBe(true);
      }
    }
  });

  it("explains the daily purchase limit to a retailer without the admin details", () => {
    const [top] = knowledgeBase().search("el socio alcanzó el límite diario de compras con puntos, no se acreditaron", "retailer");
    expect(top).toMatchObject({ docId: "retailer-panel", heading: "Límite diario de compras con puntos" });
    expect(top.text).toContain("pesos gastados");
    const forRetailer = knowledgeBase().search("límite diario compras plaza alertas", "retailer", 10);
    expect(forRetailer.every((r) => r.docId !== "admin-panel")).toBe(true);
  });

  it("hides admin-only documents from members", () => {
    const results = knowledgeBase().search("métricas de la plaza tasa de conversión ocupación", "user", 10);
    expect(results.every((r) => r.docId !== "admin-panel")).toBe(true);
    const adminResults = knowledgeBase().search("métricas de la plaza tasa de conversión ocupación", "admin");
    expect(adminResults[0].docId).toBe("admin-panel");
  });
});

describe("tools", () => {
  it("only exposes each role's own tools", () => {
    const names = (role: "user" | "admin" | "retailer") => toolDefinitions(role).map((t) => t.name);
    expect(names("user")).toEqual(["search_knowledge_base", "get_my_wallet_summary", "get_my_recent_activity"]);
    expect(names("retailer")).toContain("get_my_store_performance");
    expect(names("retailer")).not.toContain("get_plaza_overview");
    expect(names("admin")).toContain("get_store_ranking");
    for (const t of toolDefinitions("admin")) expect(t.strict).toBe(true);
  });

  it("refuses a tool outside the caller's role, even if the model asks for it", async () => {
    const { userId } = await registerUser();
    await expect(runTool({ role: "user", actorId: userId, plazaId: TEST_PLAZA_ID }, "get_plaza_overview", { period_days: 30 })).rejects.toThrow(
      /no disponible/
    );
  });

  it("validates tool input", async () => {
    const admin = await prisma.admin.create({ data: { plazaId: TEST_PLAZA_ID, name: "A", email: "a@a.com", passwordHash: "x" } });
    await expect(
      runTool({ role: "admin", actorId: admin.id, plazaId: TEST_PLAZA_ID }, "get_plaza_overview", { period_days: 9999 })
    ).rejects.toThrow(/Parámetros inválidos/);
  });

  it("computes the store ranking and plaza KPIs from the database", async () => {
    await seedActivity();
    const ctx = { role: "admin" as const, actorId: "admin", plazaId: TEST_PLAZA_ID };
    const ranking = (await runTool(ctx, "get_store_ranking", {
      period_days: 30, metric: "points", order: "desc", limit: 5, category: "",
    })).data as { ranking: { store: string; pointsIssued: number; visits: number; uniqueCustomers: number }[] };
    expect(ranking.ranking[0]).toMatchObject({ store: "Tienda Test", pointsIssued: 1000, visits: 3, uniqueCustomers: 2 });
    expect(ranking.ranking[1]).toMatchObject({ store: "Café Central", pointsIssued: 50 });

    const filtered = (await runTool(ctx, "get_store_ranking", {
      period_days: 30, metric: "visits", order: "desc", limit: 5, category: "restaurantes",
    })).data as { ranking: { store: string }[] };
    expect(filtered.ranking.map((r) => r.store)).toEqual(["Café Central"]);

    const overview = (await runTool(ctx, "get_plaza_overview", { period_days: 30 })).data as Record<string, unknown>;
    expect(overview).toMatchObject({ totalMembers: 2, visits: 4, pointsIssued: 1050, activeMembers: 2, pointsIssuedValueMxn: 105 });
  });

  it("scopes retailer data to their own store", async () => {
    const { a, b } = await seedActivity();
    await createRetailer(b.id, "cafe@test.com");
    const retailer = await prisma.retailer.findUniqueOrThrow({ where: { email: "cafe@test.com" } });
    const out = (await runTool({ role: "retailer", actorId: retailer.id, plazaId: TEST_PLAZA_ID }, "get_my_store_performance", { period_days: 30 }))
      .data as { store: string; current: { visits: number; pointsIssued: number } };
    expect(out.store).toBe("Café Central");
    expect(out.current).toMatchObject({ visits: 1, pointsIssued: 50 });
    expect(a.id).not.toBe(b.id);
  });

  it("reports a promotion as active only while members can get it, and dates in the plaza's time zone", async () => {
    const { a } = await seedActivity();
    await createRetailer(a.id, "promo@test.com");
    const retailer = await prisma.retailer.findUniqueOrThrow({ where: { email: "promo@test.com" } });
    // 23:59:59 of May 20 in Mexico City is already May 21 in UTC.
    const expiresAt = new Date("2031-05-21T05:59:59Z");
    const promotion = await prisma.promotion.create({
      data: { plazaId: TEST_PLAZA_ID, retailerId: retailer.id, storeId: a.id, title: "2x1", description: "x", pointsCost: 10, expiresAt },
    });
    const ctx = { role: "admin" as const, actorId: "admin", plazaId: TEST_PLAZA_ID };
    const performance = async (only_active: boolean) =>
      (await runTool(ctx, "get_promotion_performance", { limit: 10, only_active })).data as { active: boolean; expiresAt: string }[];
    expect(await performance(true)).toMatchObject([{ active: true, expiresAt: "2031-05-20" }]);

    await prisma.store.update({ where: { id: a.id }, data: { active: false } });
    expect(await performance(true)).toEqual([]);
    expect(await performance(false)).toMatchObject([{ active: false }]);
    await prisma.store.update({ where: { id: a.id }, data: { active: true } });
    await prisma.promotion.update({ where: { id: promotion.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await performance(false)).toMatchObject([{ active: false }]);

    const { userId } = await registerUser("cupon@test.com");
    const coupon = await prisma.coupon.create({
      data: { plazaId: TEST_PLAZA_ID, title: "2x1", description: "x", type: "PERK", value: "Promoción", expiresAt },
    });
    await prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: coupon.id } });
    const wallet = (await runTool({ role: "user", actorId: userId, plazaId: TEST_PLAZA_ID }, "get_my_wallet_summary", {})).data;
    expect(wallet).toMatchObject({ activeCoupons: [{ expiresAt: "2031-05-20" }] });
  });

  it("never returns other members' emails or names from admin tools", async () => {
    await seedActivity();
    const ctx = { role: "admin" as const, actorId: "admin", plazaId: TEST_PLAZA_ID };
    const outputs = await Promise.all([
      runTool(ctx, "get_plaza_overview", { period_days: 30 }),
      runTool(ctx, "get_store_ranking", { period_days: 30, metric: "points", order: "desc", limit: 10, category: "" }),
      runTool(ctx, "get_tier_distribution", {}),
      runTool(ctx, "get_activity_trend", { period_days: 30, granularity: "day" }),
      runTool(ctx, "get_promotion_performance", { limit: 10, only_active: false }),
    ]);
    const dump = JSON.stringify(outputs);
    expect(dump).not.toMatch(/@test\.com/);
    expect(dump).not.toContain("Ana");
  });
});

describe("agent loop", () => {
  it("runs tools, sends results back and tracks tokens, cost and latency", async () => {
    await seedActivity();
    const { client, requests } = fakeModel([
      { content: [toolUse("get_plaza_overview", { period_days: 30 }), toolUse("get_tier_distribution", {})], stop: "tool_use" },
      { content: [text("En los últimos 30 días hubo 4 visitas.")], stop: "end_turn" },
    ]);

    const result = await runAgent(client, { role: "admin", actorId: "admin", plazaId: TEST_PLAZA_ID }, [{ role: "user", content: "¿Cómo vamos?" }]);

    expect(result.reply).toBe("En los últimos 30 días hubo 4 visitas.");
    expect(result.steps).toBe(2);
    expect(result.toolCalls.map((c) => c.name)).toEqual(["get_plaza_overview", "get_tier_distribution"]);
    expect(result.toolCalls.every((c) => c.error === null)).toBe(true);
    expect(result).toMatchObject({ inputTokens: 2000, outputTokens: 200, cacheReadTokens: 4000 });
    expect(result.costUsd).toBeCloseTo(costUsd("claude-opus-5-5", { inputTokens: 2000, outputTokens: 200, cacheReadTokens: 4000, cacheWriteTokens: 0 }));

    // Both tool results go back in a single user message, after the assistant turn.
    const second = requests[1].messages;
    const last = second[second.length - 1];
    expect(last.role).toBe("user");
    expect((last.content as { type: string }[]).map((b) => b.type)).toEqual(["tool_result", "tool_result"]);

    // Request shape: cached system prompt, effort set, only admin tools, date in the first user turn.
    expect(requests[0].system).toEqual([expect.objectContaining({ cache_control: { type: "ephemeral" } })]);
    expect(requests[0].output_config).toEqual({ effort: "low" });
    expect(requests[0].tools?.length).toBe(toolDefinitions("admin").length);
    expect(String(requests[0].messages[0].content)).toMatch(/^\[Fecha de hoy:/);
  });

  it("returns tool errors to the model instead of crashing", async () => {
    const { userId } = await registerUser();
    const { client, requests } = fakeModel([
      { content: [toolUse("get_plaza_overview", { period_days: 30 })], stop: "tool_use" },
      { content: [text("No tengo acceso a esos datos.")], stop: "end_turn" },
    ]);
    const result = await runAgent(client, { role: "user", actorId: userId, plazaId: TEST_PLAZA_ID }, [{ role: "user", content: "Dame las ventas de la plaza" }]);
    expect(result.toolCalls[0].error).toMatch(/no disponible/);
    const sent = requests[1].messages.at(-1)!.content as { is_error?: boolean }[];
    expect(sent[0].is_error).toBe(true);
    expect(result.reply).toBe("No tengo acceso a esos datos.");
  });

  it("stops after the step limit", async () => {
    const loop = Array.from({ length: 3 }, (_, i) => ({
      content: [toolUse("search_knowledge_base", { query: "niveles" }, `tu_${i}`)],
      stop: "tool_use" as const,
    }));
    const { client } = fakeModel(loop);
    const result = await runAgent(client, { role: "user", actorId: "x", plazaId: TEST_PLAZA_ID }, [{ role: "user", content: "hola" }], {
      model: "claude-opus-5-5", effort: "low", maxSteps: 3,
    });
    expect(result.error).toBe("max_steps");
    expect(result.sources[0]).toEqual({ id: "tiers", title: "Niveles y puntos" });
  });

  it("answers a refusal with a safe message", async () => {
    const { client } = fakeModel([{ content: [], stop: "refusal" }]);
    const result = await runAgent(client, { role: "user", actorId: "x", plazaId: TEST_PLAZA_ID }, [{ role: "user", content: "..." }]);
    expect(result.reply).toMatch(/No puedo ayudar/);
  });
});

describe("assistant endpoints", () => {
  it("returns 503 when no model is configured", async () => {
    const prev = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const { token } = await registerUser();
    const res = await api().post("/assistant/chat").set(bearer(token)).send({ messages: [{ role: "user", content: "hola" }] });
    expect(res.status).toBe(503);
    if (prev) process.env.ANTHROPIC_API_KEY = prev;
  });

  it("answers, logs the run, and shows it in the admin metrics", async () => {
    const { token } = await registerUser();
    const { client } = fakeModel([
      { content: [toolUse("get_my_wallet_summary", {})], stop: "tool_use" },
      { content: [text("Tienes 0 puntos y estás en Silver.")], stop: "end_turn" },
    ]);
    setAssistantClientForTests(client);

    const res = await api()
      .post("/assistant/chat")
      .set(bearer(token))
      .send({ messages: [{ role: "user", content: "¿Cuántos puntos tengo?" }] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ reply: "Tienes 0 puntos y estás en Silver.", toolCalls: [{ name: "get_my_wallet_summary" }] });
    expect(res.body.metrics.costUsd).toBeGreaterThan(0);

    const runs = await prisma.assistantRun.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ role: "user", question: "¿Cuántos puntos tengo?", steps: 2 });

    const adminToken = await createAdmin();
    const metrics = await api().get("/admin/assistant/metrics?days=7").set(bearer(adminToken));
    expect(metrics.status).toBe(200);
    expect(metrics.body).toMatchObject({ runs: 1, errorRate: 0, toolUsage: [{ name: "get_my_wallet_summary", count: 1 }] });
    // La plaza ve el uso, no lo que se preguntó ni lo que se respondió.
    expect(metrics.body.recent).toHaveLength(1);
    for (const hidden of ["question", "reply"]) expect(metrics.body.recent[0]).not.toHaveProperty(hidden);
    expect(JSON.stringify(metrics.body)).not.toContain("puntos tengo");
    expect(metrics.body.cacheHitRate).toBeCloseTo(4000 / 6000);

    expect((await api().get("/admin/assistant/metrics").set(bearer(token))).status).toBe(403);
  });

  it("rejects malformed conversations", async () => {
    const { token } = await registerUser();
    setAssistantClientForTests(fakeModel([]).client);
    const res = await api().post("/assistant/chat").set(bearer(token)).send({ messages: [{ role: "assistant", content: "hola" }] });
    expect(res.status).toBe(400);
  });
});
