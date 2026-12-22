import { isAxiosError } from "axios";
import { api } from "../api/client";

/* ---------- API contract: POST /assistant/chat (server/src/routes/assistant.ts) ---------- */

export interface AssistantToolCall {
  name: string;
  input: Record<string, unknown>;
}

export interface AssistantSource {
  id: string;
  title: string;
}

export interface AssistantChatResponse {
  runId: string;
  reply: string;
  toolCalls?: AssistantToolCall[];
  sources?: AssistantSource[];
  // `metrics` (cost, tokens) is also returned but intentionally never read or shown to members.
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: AssistantToolCall[];
  sources?: AssistantSource[];
}

export type ChatError =
  | { kind: "unavailable" }
  | { kind: "rate_limited"; message: string }
  | { kind: "generic"; message: string };

/** Max messages sent to the backend (contract: keep at most the last 12). */
export const MAX_HISTORY = 12;

/** Max characters per message accepted by the backend. */
export const MAX_MESSAGE_LENGTH = 2000;

/** Spanish labels for the assistant's data tools; same map as web/app/components/AssistantChat.tsx. */
const toolLabels: Record<string, string> = {
  // Must match the tool names in server/src/assistant/tools.ts.
  search_knowledge_base: "documentación del programa",
  get_my_wallet_summary: "tu billetera",
  get_my_recent_activity: "tus movimientos",
  get_my_store_performance: "métricas de tu tienda",
  get_my_promotions: "tus promociones",
  get_plaza_overview: "métricas de la plaza",
  get_store_ranking: "ranking de tiendas",
  get_tier_distribution: "distribución por nivel",
  get_activity_trend: "tendencia de actividad",
  get_promotion_performance: "promociones de la plaza",
};

export function toolLabel(name: string) {
  return toolLabels[name] ?? name.replace(/^get_/, "").replace(/_/g, " ");
}

/** Muted line shown under a reply: which data and sources were consulted. */
export function describeReplyMeta(message: ChatMessage): string | null {
  const tools = [...new Set((message.toolCalls ?? []).map((t) => toolLabel(t.name)))];
  const sources = [...new Set((message.sources ?? []).map((s) => s.title))];
  const parts: string[] = [];
  if (tools.length) parts.push(`Datos: ${tools.join(", ")}`);
  if (sources.length) parts.push(`Fuente: ${sources.join(", ")}`);
  return parts.length ? parts.join(" · ") : null;
}

const ASSISTANT_TIMEOUT_MS = 90_000;

let idCounter = 0;
export function nextMessageId() {
  idCounter += 1;
  return `m${Date.now()}-${idCounter}`;
}

/** Conversation sent to the backend: last 12 messages, starting with a user turn. */
export function buildHistory(messages: ChatMessage[]) {
  const recent = messages.slice(-MAX_HISTORY);
  while (recent.length > 0 && recent[0].role !== "user") recent.shift();
  // The server caps every message at 2000 chars; long assistant replies are trimmed so a
  // long answer does not make every follow-up question fail.
  return recent
    .filter(({ content }) => content.trim().length > 0) // the server rejects empty messages
    .map(({ role, content }) => ({ role, content: content.slice(0, MAX_MESSAGE_LENGTH) }));
}

/** Sends the conversation using the shared API client (Bearer token from the current session). */
export async function sendAssistantChat(messages: ChatMessage[]) {
  const { data } = await api.post<AssistantChatResponse>("/assistant/chat", { messages: buildHistory(messages) }, {
    // Multi-step tool calls can take longer than the client's default 20 s timeout.
    timeout: ASSISTANT_TIMEOUT_MS,
  });
  return data;
}

export function toChatError(err: unknown): ChatError {
  if (isAxiosError(err) && err.response) {
    const status = err.response.status;
    const serverMessage = (err.response.data as { error?: unknown } | undefined)?.error;
    const message = typeof serverMessage === "string" ? serverMessage : "";
    if (status === 503) return { kind: "unavailable" };
    if (status === 429) {
      return {
        kind: "rate_limited",
        message: message || "Has hecho demasiadas preguntas seguidas. Espera un momento e inténtalo de nuevo.",
      };
    }
    if (status === 401) return { kind: "generic", message: "Tu sesión expiró. Vuelve a iniciar sesión." };
    return { kind: "generic", message: message || "El asistente no pudo responder en este momento. Intenta de nuevo." };
  }
  if (isAxiosError(err) && err.code === "ECONNABORTED") {
    return { kind: "generic", message: "El asistente tardó demasiado en responder. Intenta con una pregunta más corta." };
  }
  return { kind: "generic", message: "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo." };
}
