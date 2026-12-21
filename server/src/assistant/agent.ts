import Anthropic from "@anthropic-ai/sdk";
import { Role } from "../types";
import { costUsd, TokenUsage } from "./pricing";
import { systemPrompt } from "./prompts";
import { runTool, Source, ToolContext, toolDefinitions } from "./tools";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolCallRecord {
  name: string;
  input: unknown;
  latencyMs: number;
  error: string | null;
}

// Transcript turn in the eval report format (see server/evals/README.md).
export interface TraceTurn {
  role: "system" | "user" | "assistant" | "tool_call" | "tool_result";
  content: string;
  name?: string;
}

export interface AgentResult extends TokenUsage {
  reply: string;
  model: string;
  toolCalls: ToolCallRecord[];
  sources: Source[];
  steps: number;
  latencyMs: number;
  modelLatencyMs: number;
  toolLatencyMs: number;
  costUsd: number;
  stopReason: string | null;
  error: string | null;
  transcript: TraceTurn[];
}

// The subset of the SDK the agent uses; tests pass a fake with the same shape.
export interface MessagesClient {
  beta: { messages: { create(params: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> } };
}

export interface AgentConfig {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxSteps: number;
}

export function defaultConfig(): AgentConfig {
  return {
    model: process.env.ASSISTANT_MODEL || "claude-opus-5-5",
    effort: (process.env.ASSISTANT_EFFORT as AgentConfig["effort"]) || "low",
    maxSteps: Number(process.env.ASSISTANT_MAX_STEPS) || 6,
  };
}

const MAX_TOOL_RESULT_CHARS = 12_000;

function todayInMexico() {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date());
}

export async function runAgent(
  client: MessagesClient,
  ctx: ToolContext,
  history: ChatMessage[],
  config: AgentConfig = defaultConfig()
): Promise<AgentResult> {
  const started = Date.now();
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const result: AgentResult = {
    reply: "",
    model: config.model,
    toolCalls: [],
    sources: [],
    steps: 0,
    latencyMs: 0,
    modelLatencyMs: 0,
    toolLatencyMs: 0,
    costUsd: 0,
    stopReason: null,
    error: null,
    transcript: [],
    ...usage,
  };

  // Today's date rides in the first user turn, not the system prompt, so the system prompt stays cacheable.
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m, i) => ({
    role: m.role,
    content: i === 0 ? `[Fecha de hoy: ${todayInMexico()}]\n\n${m.content}` : m.content,
  }));

  const tools = toolDefinitions(ctx.role as Role);
  result.transcript.push({ role: "system", content: systemPrompt(ctx.role) });
  for (const m of messages) result.transcript.push({ role: m.role, content: String(m.content) });
  const finish = () => {
    Object.assign(result, usage);
    result.latencyMs = Date.now() - started;
    return result;
  };

  try {
    while (result.steps < config.maxSteps) {
      result.steps += 1;
      const t0 = Date.now();
      const response = await client.beta.messages.create({
        model: config.model,
        max_tokens: 16000,
        system: [{ type: "text", text: systemPrompt(ctx.role), cache_control: { type: "ephemeral" } }],
        tools,
        messages,
        output_config: { effort: config.effort },
        // If the model declines on a safety classifier, the API retries on a fallback model in the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      result.modelLatencyMs += Date.now() - t0;
      result.model = response.model;
      result.stopReason = response.stop_reason;

      const u = response.usage;
      const step: TokenUsage = {
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      };
      usage.inputTokens += step.inputTokens;
      usage.outputTokens += step.outputTokens;
      usage.cacheReadTokens += step.cacheReadTokens;
      usage.cacheWriteTokens += step.cacheWriteTokens;
      result.costUsd += costUsd(response.model, step);

      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      if (text) result.transcript.push({ role: "assistant", content: text });

      if (response.stop_reason === "refusal") {
        result.reply = "No puedo ayudar con esa solicitud. Puedo responder preguntas sobre el programa Loyvanta y tus datos.";
        return finish();
      }
      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      if (response.stop_reason !== "tool_use") {
        // end_turn, max_tokens, stop_sequence: return what the model wrote.
        result.reply = text || "No pude generar una respuesta. Intenta reformular la pregunta.";
        if (response.stop_reason === "max_tokens") result.error = "max_tokens";
        return finish();
      }

      messages.push({ role: "assistant", content: response.content });
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

      // Run all tool calls of this turn in parallel and send every result back in one user message.
      const t1 = Date.now();
      const toolResults = await Promise.all(
        toolUses.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const callStart = Date.now();
          const record: ToolCallRecord = { name: call.name, input: call.input, latencyMs: 0, error: null };
          result.toolCalls.push(record);
          result.transcript.push({ role: "tool_call", name: call.name, content: JSON.stringify(call.input, null, 2) });
          try {
            const out = await runTool(ctx, call.name, call.input);
            for (const s of out.sources ?? []) {
              if (!result.sources.some((x) => x.id === s.id)) result.sources.push(s);
            }
            record.latencyMs = Date.now() - callStart;
            return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(out.data).slice(0, MAX_TOOL_RESULT_CHARS) };
          } catch (err) {
            record.latencyMs = Date.now() - callStart;
            record.error = err instanceof Error ? err.message : String(err);
            return { type: "tool_result", tool_use_id: call.id, is_error: true, content: record.error };
          }
        })
      );
      result.toolLatencyMs += Date.now() - t1;
      for (const r of toolResults) result.transcript.push({ role: "tool_result", content: String(r.content) });
      messages.push({ role: "user", content: toolResults });
    }

    result.error = "max_steps";
    result.reply = "La consulta requirió demasiados pasos. Intenta una pregunta más específica.";
    return finish();
  } catch (err) {
    result.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    result.reply = "";
    throw Object.assign(new AgentRunError(result.error), { result: finish() });
  }
}

export class AgentRunError extends Error {
  result?: AgentResult;
}
