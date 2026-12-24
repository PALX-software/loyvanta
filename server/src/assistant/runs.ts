import { Prisma } from "@prisma/client";
import { lockOpenAccount } from "../lib/memberAccount";
import { prisma } from "../lib/prisma";
import { AgentResult } from "./agent";
import { ToolContext } from "./tools";

export async function recordRun(ctx: ToolContext, question: string, r: AgentResult) {
  return prisma.$transaction(async (tx) => {
    // The member may have closed the account while the answer was being written: keep only the cost.
    const keep = ctx.role !== "user" || (await lockOpenAccount(tx, ctx.actorId));
    return tx.assistantRun.create({ data: runData(ctx, keep ? question : "", keep ? r : { ...r, reply: "", toolCalls: [], sources: [] }) });
  });
}

function runData(ctx: ToolContext, question: string, r: AgentResult): Prisma.AssistantRunUncheckedCreateInput {
  return {
    plazaId: ctx.plazaId,
    role: ctx.role,
    actorId: ctx.actorId,
    question: question.slice(0, 2000),
    reply: r.reply.slice(0, 8000),
    model: r.model,
    latencyMs: r.latencyMs,
    modelLatencyMs: r.modelLatencyMs,
    toolLatencyMs: r.toolLatencyMs,
    steps: r.steps,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    cacheReadTokens: r.cacheReadTokens,
    cacheWriteTokens: r.cacheWriteTokens,
    costUsd: r.costUsd,
    toolCalls: r.toolCalls as unknown as Prisma.InputJsonValue,
    sources: r.sources as unknown as Prisma.InputJsonValue,
    stopReason: r.stopReason,
    error: r.error,
  };
}

function percentile(sorted: number[], p: number) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

// Metrics of one plaza's assistant runs only.
export async function assistantMetrics(plazaId: string, days: number) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const runs = await prisma.assistantRun.findMany({ where: { plazaId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" } });

  const summarize = (list: typeof runs) => {
    const lat = list.map((r) => r.latencyMs).sort((a, b) => a - b);
    const cost = list.reduce((s, r) => s + r.costUsd, 0);
    return {
      runs: list.length,
      p50LatencyMs: percentile(lat, 50),
      p95LatencyMs: percentile(lat, 95),
      totalCostUsd: cost,
      avgCostUsd: list.length ? cost / list.length : 0,
    };
  };

  const all = summarize(runs);
  const promptTokens = runs.reduce((s, r) => s + r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens, 0);
  const cacheRead = runs.reduce((s, r) => s + r.cacheReadTokens, 0);

  const toolCounts = new Map<string, number>();
  for (const r of runs) {
    for (const call of r.toolCalls as { name: string }[]) toolCounts.set(call.name, (toolCounts.get(call.name) ?? 0) + 1);
  }

  const byRole = ["admin", "retailer", "user"].map((role) => {
    const s = summarize(runs.filter((r) => r.role === role));
    return { role: role === "user" ? "member" : role, runs: s.runs, avgCostUsd: s.avgCostUsd, p50LatencyMs: s.p50LatencyMs };
  });

  const byDay = new Map<string, typeof runs>();
  for (const r of runs) {
    const day = r.createdAt.toISOString().slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const daily = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const s = summarize(list);
      return { date, runs: s.runs, costUsd: s.totalCostUsd, p50LatencyMs: s.p50LatencyMs };
    });

  return {
    days,
    ...all,
    errorRate: runs.length ? runs.filter((r) => r.error).length / runs.length : 0,
    avgInputTokens: runs.length ? Math.round(promptTokens / runs.length) : 0,
    avgOutputTokens: runs.length ? Math.round(runs.reduce((s, r) => s + r.outputTokens, 0) / runs.length) : 0,
    cacheHitRate: promptTokens ? cacheRead / promptTokens : 0,
    byRole,
    toolUsage: [...toolCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    daily,
    // Without the question: the plaza does not read what people ask.
    recent: runs.slice(0, 20).map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      role: r.role === "user" ? "member" : r.role,
      latencyMs: r.latencyMs,
      costUsd: r.costUsd,
      toolCalls: (r.toolCalls as { name: string }[]).map((c) => c.name),
      error: r.error,
    })),
  };
}
