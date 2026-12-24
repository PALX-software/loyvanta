import { plazaDayStart } from "../lib/fraud";
import { prisma } from "../lib/prisma";

// Daily spending cap of the assistant, so many accounts asking at once cannot run up the bill.
// Kept in memory (one API instance, like the other limits) and started from AssistantRun, so a
// restart keeps it, except for the runs of accounts closed that day (closing deletes them). It is
// approximate by at most the questions in flight, each counted at RESERVED_USD until it ends.
const RESERVED_USD = 0.2;

const usdFromEnv = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

type Day = { start: number; total: number; plazas: Map<string, number> };
let loading: { start: number; day: Promise<Day> } | null = null;

async function today(): Promise<Day> {
  const start = plazaDayStart().getTime();
  if (loading?.start !== start) {
    const day = prisma.assistantRun
      .groupBy({ by: ["plazaId"], where: { createdAt: { gte: new Date(start) } }, _sum: { costUsd: true } })
      .then((rows) => {
        const plazas = new Map(rows.map((r) => [r.plazaId, r._sum.costUsd ?? 0]));
        return { start, plazas, total: [...plazas.values()].reduce((a, b) => a + b, 0) };
      });
    loading = { start, day };
    day.catch(() => { if (loading?.day === day) loading = null; });
  }
  return (loading as { day: Promise<Day> }).day;
}

const add = (day: Day, plazaId: string, costUsd: number) => {
  day.total += costUsd;
  day.plazas.set(plazaId, (day.plazas.get(plazaId) ?? 0) + costUsd);
};

/**
 * Reserves one question of this plaza, or returns null if today's spending is used up. Call the
 * returned function once with the real cost when the question ends.
 */
export async function reserveAssistantCost(plazaId: string) {
  const day = await today();
  const allowed = day.total < usdFromEnv("ASSISTANT_DAILY_BUDGET_USD", 10)
    && (day.plazas.get(plazaId) ?? 0) < usdFromEnv("ASSISTANT_DAILY_BUDGET_USD_PER_PLAZA", 5);
  if (!allowed) return null;
  add(day, plazaId, RESERVED_USD);
  return (costUsd: number) => add(day, plazaId, costUsd - RESERVED_USD);
}

export function resetAssistantBudgetForTests() {
  loading = null;
}
