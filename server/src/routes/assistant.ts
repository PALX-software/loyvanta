import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { AgentRunError, runAgent } from "../assistant/agent";
import { reserveAssistantCost } from "../assistant/budget";
import { getAssistantClient, isAssistantConfigured } from "../assistant/client";
import { createRateLimiter } from "../assistant/rateLimit";
import { assistantMetrics, recordRun } from "../assistant/runs";
import { ToolContext } from "../assistant/tools";
import { AuthedRequest, requireAuth, requireRole } from "../middleware/auth";
import { Role } from "../types";
import { plazaOf } from "../lib/tenant";

const router = Router();

const MAX_HISTORY = 12;
const allow = createRateLimiter(Number(process.env.ASSISTANT_RATE_LIMIT) || 20, 10 * 60 * 1000);

const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(2000) }))
    .min(1)
    .max(50)
    .refine((m) => m[m.length - 1].role === "user", "El último mensaje debe ser del usuario"),
});

router.post("/chat", requireAuth, async (req: AuthedRequest, res) => {
  if (!isAssistantConfigured()) {
    return res.status(503).json({ error: "El asistente aún no está disponible." });
  }
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  const ctx: ToolContext = { role: req.role as Role, actorId: req.userId as string, plazaId: plazaOf(req) };
  if (!allow(`${ctx.role}:${ctx.actorId}`)) {
    return res.status(429).json({ error: "Hiciste muchas preguntas seguidas. Intenta de nuevo en unos minutos." });
  }

  const settleCost = await reserveAssistantCost(ctx.plazaId);
  if (!settleCost) {
    console.warn("[asistente] Se alcanzó el gasto diario permitido", { plaza: ctx.plazaId });
    return res.status(503).json({ error: "El Asistente llegó a su límite de preguntas por ahora. Intenta más tarde." });
  }

  // Keep the most recent turns, starting on a user message as the API requires.
  let history = parsed.data.messages.slice(-MAX_HISTORY);
  while (history.length && history[0].role !== "user") history = history.slice(1);
  const question = history[history.length - 1].content;

  let costUsd = 0;
  try {
    const result = await runAgent(getAssistantClient(), ctx, history);
    costUsd = result.costUsd;
    const run = await recordRun(ctx, question, result);
    res.json({
      runId: run.id,
      reply: result.reply,
      toolCalls: result.toolCalls.map((c) => ({ name: c.name, input: c.input })),
      sources: result.sources,
      metrics: {
        model: result.model,
        latencyMs: result.latencyMs,
        inputTokens: result.inputTokens + result.cacheReadTokens + result.cacheWriteTokens,
        outputTokens: result.outputTokens,
        costUsd: result.costUsd,
      },
    });
  } catch (err) {
    if (err instanceof AgentRunError && err.result) {
      costUsd = err.result.costUsd;
      await recordRun(ctx, question, err.result).catch(() => undefined);
    }
    console.error("Assistant run failed", err instanceof Error ? err.message : "unknown");
    res.status(502).json({ error: "El asistente no pudo responder en este momento. Intenta de nuevo." });
  } finally {
    settleCost(costUsd);
  }
});

export default router;

// Mounted at /admin/assistant.
export const assistantAdminRouter = Router();
assistantAdminRouter.get("/metrics", requireRole("admin"), async (req: AuthedRequest, res) => {
  const days = z.coerce.number().int().min(1).max(90).catch(7).parse(req.query.days);
  res.json(await assistantMetrics(plazaOf(req), days));
});
