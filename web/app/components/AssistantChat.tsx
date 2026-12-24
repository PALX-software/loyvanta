"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ChatIcon } from "./portal/icons";
import { card, focusRing, insetCard, outlineButton, primaryButton } from "./portal/styles";
import { ApiError, apiFetch } from "../lib/api";

/* ---------- API contract: POST /assistant/chat ---------- */

export interface AssistantToolCall {
  name: string;
  input: Record<string, unknown>;
}

export interface AssistantSource {
  title: string;
  id: string;
}

export interface AssistantRunMetrics {
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface AssistantChatResponse {
  runId: string;
  reply: string;
  toolCalls?: AssistantToolCall[];
  sources?: AssistantSource[];
  metrics?: AssistantRunMetrics;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: AssistantToolCall[];
  sources?: AssistantSource[];
  metrics?: AssistantRunMetrics;
}

type ChatError =
  | { kind: "unavailable" }
  | { kind: "rate_limited"; message: string }
  | { kind: "generic"; message: string };

/** Max characters per message accepted by the backend (server/src/routes/assistant.ts). */
const MAX_MESSAGE_LENGTH = 2000;

/** Max messages sent to the backend (contract: keep at most the last 12). */
const MAX_HISTORY = 12;

/** Human-readable (Spanish) labels for the assistant's data tools. Unknown tools fall back to a humanized name. */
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

/* ---------- Tiny formatter: line breaks, **bold**, bullet/numbered lists, # headings ---------- */

function renderInline(text: string): ReactNode[] {
  // Split on **bold** segments; odd indexes are the bold parts.
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
    i % 2 === 1 ? (
      <strong key={i} className="font-semibold">
        {part}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  );
}

type Block =
  | { type: "p"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "h"; text: string };

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);

    if (!line.trim()) {
      blocks.push({ type: "p", lines: [] }); // paragraph break
    } else if (bullet) {
      if (last?.type === "ul") last.items.push(bullet[1]);
      else blocks.push({ type: "ul", items: [bullet[1]] });
    } else if (numbered) {
      if (last?.type === "ol") last.items.push(numbered[1]);
      else blocks.push({ type: "ol", items: [numbered[1]] });
    } else if (heading) {
      blocks.push({ type: "h", text: heading[1] });
    } else if (last?.type === "p") {
      last.lines.push(line);
    } else {
      blocks.push({ type: "p", lines: [line] });
    }
  }
  return blocks.filter((b) => b.type !== "p" || b.lines.length > 0);
}

export function FormattedText({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {parseBlocks(text).map((block, i) => {
        if (block.type === "h") {
          return (
            <p key={i} className="font-bold">
              {renderInline(block.text)}
            </p>
          );
        }
        if (block.type === "ul" || block.type === "ol") {
          const ListTag = block.type;
          return (
            <ListTag key={i} className={`space-y-1 pl-5 ${block.type === "ul" ? "list-disc" : "list-decimal"}`}>
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/* ---------- Helpers ---------- */

export function formatUsd(value: number) {
  const digits = value !== 0 && Math.abs(value) < 0.1 ? 4 : 2;
  return `US$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatLatency(ms: number) {
  return ms >= 1000 ? `${(ms / 1000).toLocaleString("es-MX", { maximumFractionDigits: 1 })} s` : `${Math.round(ms)} ms`;
}

function uniqueLabels(toolCalls: AssistantToolCall[] = []) {
  return [...new Set(toolCalls.map((t) => toolLabel(t.name)))];
}

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `m${Date.now()}-${idCounter}`;
}

/** Conversation sent to the backend: last 12 visible messages, starting with a user turn. */
function buildHistory(messages: ChatMessage[]) {
  const recent = messages.slice(-MAX_HISTORY);
  while (recent.length > 0 && recent[0].role !== "user") recent.shift();
  // El servidor limita cada mensaje a 2000 caracteres; una respuesta larga del asistente
  // se recorta para que las preguntas siguientes no fallen con 400.
  return recent
    .map(({ role, content }) => ({ role, content: content.trim().slice(0, MAX_MESSAGE_LENGTH) }))
    .filter(({ content }) => content.length > 0); // el servidor rechaza mensajes vacíos
}

/* ---------- Component ---------- */

interface AssistantChatProps {
  /** localStorage key of the logged-in role's token (ADMIN_TOKEN_KEY, RETAILER_TOKEN_KEY, MEMBER_TOKEN_KEY). */
  tokenKey: string;
  /** Starter questions shown while the conversation is empty. */
  suggestions: string[];
  /** Show latency, tokens and cost under each reply (admin only). */
  showMetrics?: boolean;
  /** Placeholder for the input. */
  placeholder?: string;
}

export default function AssistantChat({
  tokenKey,
  suggestions,
  showMetrics = false,
  placeholder = "Escribe tu pregunta...",
}: AssistantChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ChatError | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    // Sin conversación se queda arriba: bajar ocultaría el título de bienvenida.
    if (el && (messages.length > 0 || error)) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, loading, error]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || loading) return;

    const userMessage: ChatMessage = { id: nextId(), role: "user", content: question };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setError(null);
    setLoading(true);

    try {
      const res = await apiFetch<AssistantChatResponse>("/assistant/chat", tokenKey, {
        method: "POST",
        body: JSON.stringify({ messages: buildHistory(nextMessages) }),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: res.runId || nextId(),
          role: "assistant",
          content: res.reply,
          toolCalls: res.toolCalls,
          sources: res.sources,
          metrics: res.metrics,
        },
      ]);
    } catch (err) {
      // Drop the unanswered question and put it back in the input so it can be retried.
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      setInput(question);
      if (err instanceof ApiError && err.status === 503) {
        setError({ kind: "unavailable" });
      } else if (err instanceof ApiError && err.status === 429) {
        setError({ kind: "rate_limited", message: err.message });
      } else if (err instanceof ApiError) {
        setError({ kind: "generic", message: err.message });
      } else {
        setError({ kind: "generic", message: "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo." });
      }
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  }

  function reset() {
    setMessages([]);
    setError(null);
    setInput("");
  }

  const empty = messages.length === 0;

  return (
    <div className={`flex h-[calc(100dvh-17rem)] min-h-[420px] flex-col overflow-hidden md:h-[calc(100dvh-14rem)] ${card}`}>
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" aria-live="polite">
        {empty && !error && (
          <div className="flex min-h-full flex-col items-center justify-center py-2 text-center">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-full bg-lv-surface-variant text-lv-primary"><ChatIcon className="h-6 w-6" /></span>
            <h2 className="mt-4 font-display text-headline-md text-lv-on-surface">¿En qué te ayudo hoy?</h2>
            <p className="mt-1 max-w-md text-body-md text-lv-on-surface-variant">
              Pregunta sobre tus estadísticas o sobre el programa de lealtad Loyvanta. Prueba con alguna de estas:
            </p>
            <div className="mt-5 grid w-full max-w-2xl gap-3 sm:grid-cols-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className={`min-h-12 p-4 text-left text-body-md text-lv-on-surface transition-colors duration-150 ease-state-change hover:bg-lv-surface-container ${insetCard} ${focusRing}`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lv-lg rounded-br-lv-sm bg-lv-primary px-4 py-3 text-body-md text-lv-on-primary sm:max-w-[75%]">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={m.id} className="flex justify-start">
              <div className="max-w-[92%] sm:max-w-[80%]">
                <div className="break-words rounded-lv-lg rounded-bl-lv-sm border border-lv-outline-variant bg-lv-surface-container-low px-4 py-3 text-body-md text-lv-on-surface">
                  <FormattedText text={m.content} />
                </div>
                <AssistantMeta message={m} showMetrics={showMetrics} />
              </div>
            </div>
          )
        )}

        {loading && (
          <div className="flex justify-start">
            <div className="flex items-center gap-2 rounded-lv-lg rounded-bl-lv-sm bg-lv-surface-container-low px-4 py-3 text-body-md text-lv-on-surface-variant">
              <span className="flex gap-1" aria-hidden>
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-lv-outline [animation-delay:-0.3s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-lv-outline [animation-delay:-0.15s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-lv-outline" />
              </span>
              Consultando datos...
            </div>
          </div>
        )}

        {error && <ErrorNotice error={error} onRetry={() => send(input)} onDismiss={() => setError(null)} />}
      </div>

      <div className="border-t border-lv-outline-variant p-3 sm:p-4">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={2000}
            placeholder={placeholder}
            aria-label="Pregunta para el asistente"
            className="max-h-32 min-h-12 flex-1 resize-none rounded-lv-md border border-lv-outline bg-lv-surface-container-lowest px-4 py-3 text-body-lg text-lv-on-surface outline-none focus-visible:border-lv-primary focus-visible:ring-1 focus-visible:ring-lv-primary"
          />
          <button
            onClick={() => send(input)}
            disabled={loading || !input.trim()}
            className={`shrink-0 ${primaryButton}`}
          >
            Enviar
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-body-sm text-lv-on-surface-variant">
          <p>
            <span className="hidden sm:inline">Enter para enviar · Shift+Enter para nueva línea. </span>
            Las respuestas pueden contener errores.
          </p>
          {!empty && (
            <button onClick={reset} disabled={loading} className={`min-h-11 shrink-0 rounded-lv-sm px-2 text-label-lg text-lv-primary hover:underline disabled:opacity-40 ${focusRing}`}>
              Nueva conversación
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function AssistantMeta({ message, showMetrics }: { message: ChatMessage; showMetrics: boolean }) {
  const tools = uniqueLabels(message.toolCalls);
  const sources = [...new Set((message.sources ?? []).map((s) => s.title))];
  const parts: string[] = [];
  if (tools.length) parts.push(`Datos: ${tools.join(", ")}`);
  if (sources.length) parts.push(`Fuente: ${sources.join(", ")}`);
  if (showMetrics && message.metrics) {
    const m = message.metrics;
    parts.push(
      `${formatLatency(m.latencyMs)} · ${formatUsd(m.costUsd)} · ${m.inputTokens.toLocaleString("es-MX")}/${m.outputTokens.toLocaleString("es-MX")} tokens`
    );
  }
  if (!parts.length) return null;
  return <p className="mt-1.5 px-1 text-body-sm text-lv-on-surface-variant">{parts.join(" · ")}</p>;
}

function ErrorNotice({ error, onRetry, onDismiss }: { error: ChatError; onRetry: () => void; onDismiss: () => void }) {
  if (error.kind === "unavailable") {
    return (
      <div className={`mx-auto max-w-md p-6 text-center ${insetCard}`}>
        <p className="font-display text-headline-sm text-lv-on-surface">El asistente aún no está disponible</p>
        <p className="mt-1 text-body-md text-lv-on-surface-variant">
          Estamos terminando de configurarlo. Mientras tanto puedes consultar tus datos en las demás secciones del panel.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <button onClick={onRetry} className={primaryButton}>
            Reintentar
          </button>
          <button onClick={onDismiss} className={outlineButton}>
            Cerrar
          </button>
        </div>
      </div>
    );
  }

  const rate = error.kind === "rate_limited";
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lv-md px-4 py-3 text-body-md ${
        rate ? "bg-lv-secondary-container text-lv-on-secondary-container" : "bg-lv-error-container text-lv-on-error-container"
      }`}
    >
      <p>
        {rate ? error.message || "Has hecho demasiadas preguntas seguidas. Espera un momento e inténtalo de nuevo." : error.message}
      </p>
      <div className="flex gap-3 text-label-lg">
        <button onClick={onRetry} className={`min-h-11 rounded-lv-sm px-2 underline-offset-2 hover:underline ${focusRing}`}>
          Reintentar
        </button>
        <button onClick={onDismiss} className={`min-h-11 rounded-lv-sm px-2 underline-offset-2 hover:underline ${focusRing}`}>
          Cerrar
        </button>
      </div>
    </div>
  );
}
