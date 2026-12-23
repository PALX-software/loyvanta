"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLatency, formatUsd, toolLabel } from "../../../../components/AssistantChat";
import { ADMIN_TOKEN_KEY, ApiError, apiFetch } from "../../../../lib/api";

/* ---------- API contract: GET /admin/assistant/metrics?days=N ---------- */

interface RoleStats {
  role: string;
  runs: number;
  avgCostUsd: number;
  p50LatencyMs: number;
}

interface ToolUsage {
  name: string;
  count: number;
}

interface DailyStats {
  date: string;
  runs: number;
  costUsd: number;
  p50LatencyMs: number;
}

interface RecentRun {
  id: string;
  createdAt: string;
  role: string;
  question: string;
  latencyMs: number;
  costUsd: number;
  toolCalls: string[];
  error: string | null;
}

interface AssistantMetrics {
  days: number;
  runs: number;
  errorRate: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgCostUsd: number;
  totalCostUsd: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  cacheHitRate: number;
  byRole: RoleStats[];
  toolUsage: ToolUsage[];
  daily: DailyStats[];
  recent: RecentRun[];
}

type LoadResult = { days: number; data: AssistantMetrics } | { days: number; error: string; unavailable: boolean };

const PERIODS = [7, 30] as const;

const roleLabels: Record<string, string> = {
  admin: "Administración",
  retailer: "Comercio",
  member: "Socio",
};

function pct(value: number) {
  return `${(value * 100).toLocaleString("es-MX", { maximumFractionDigits: 1 })}%`;
}

function shortDate(iso: string) {
  // "2026-11-09" -> "9 nov"; parse as local date to avoid TZ shifts.
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

function dateTime(iso: string) {
  return new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function AsistenteMetricasPage() {
  const [days, setDays] = useState<number>(7);
  const [result, setResult] = useState<LoadResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<AssistantMetrics>(`/admin/assistant/metrics?days=${days}`, ADMIN_TOKEN_KEY)
      .then((data) => !cancelled && setResult({ days, data }))
      .catch((err) => {
        if (cancelled) return;
        const unavailable = err instanceof ApiError && err.status === 503;
        const message = err instanceof Error ? err.message : "No se pudieron cargar las métricas.";
        setResult({ days, error: message, unavailable });
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  const loading = !result || result.days !== days;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <Link href="/admin/dashboard/asistente" className="text-xs font-semibold text-mp-navy/50 hover:text-mp-navy">
        ← Volver al asistente
      </Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-mp-navy">Métricas del Asistente</h1>
          <p className="mt-2 text-sm text-mp-navy/60">Uso, latencia, costo y herramientas del Asistente Loyvanta.</p>
        </div>
        <div className="flex rounded-lg bg-white p-1 shadow-sm" role="group" aria-label="Periodo">
          {PERIODS.map((p) => (
            <button
              key={p}
              onClick={() => setDays(p)}
              aria-pressed={days === p}
              className={`rounded-md px-4 py-1.5 text-xs font-bold transition ${
                days === p ? "bg-mp-navy text-white" : "text-mp-navy/50 hover:text-mp-navy"
              }`}
            >
              {p} días
            </button>
          ))}
        </div>
      </div>

      {loading && <p className="mt-10 text-mp-navy/60">Cargando...</p>}

      {!loading && result && "error" in result && (
        <div className="mt-8 rounded-2xl bg-white p-8 text-center shadow-sm">
          <p className="text-sm font-bold text-mp-navy">
            {result.unavailable ? "El asistente aún no está disponible" : "No se pudieron cargar las métricas"}
          </p>
          <p className="mt-1 text-xs text-mp-navy/60">
            {result.unavailable ? "Las métricas aparecerán aquí cuando el asistente esté configurado." : result.error}
          </p>
        </div>
      )}

      {!loading && result && "data" in result && <MetricsView m={result.data} />}
    </div>
  );
}

function MetricsView({ m }: { m: AssistantMetrics }) {
  const maxToolCount = Math.max(1, ...m.toolUsage.map((t) => t.count));
  const tools = [...m.toolUsage].sort((a, b) => b.count - a.count);

  return (
    <>
      <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
        <Kpi label="Consultas" value={m.runs.toLocaleString("es-MX")} hint={`Últimos ${m.days} días`} dark />
        <Kpi label="Tasa de error" value={pct(m.errorRate)} hint={`${Math.round(m.errorRate * m.runs)} con error`} />
        <Kpi label="Latencia p50 / p95" value={formatLatency(m.p50LatencyMs)} hint={`p95: ${formatLatency(m.p95LatencyMs)}`} />
        <Kpi label="Aciertos de caché" value={pct(m.cacheHitRate)} hint="Tokens de entrada servidos desde caché" />
        <Kpi label="Costo total" value={formatUsd(m.totalCostUsd)} hint="USD en el periodo" />
        <Kpi label="Costo promedio" value={formatUsd(m.avgCostUsd)} hint="USD por consulta" />
        <Kpi label="Tokens entrada (prom.)" value={Math.round(m.avgInputTokens).toLocaleString("es-MX")} />
        <Kpi label="Tokens salida (prom.)" value={Math.round(m.avgOutputTokens).toLocaleString("es-MX")} />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <BarChart
          title="Consultas por día"
          data={m.daily.map((d) => ({ key: d.date, label: shortDate(d.date), value: d.runs }))}
          format={(v) => v.toLocaleString("es-MX")}
        />
        <BarChart
          title="Costo por día (USD)"
          data={m.daily.map((d) => ({ key: d.date, label: shortDate(d.date), value: d.costUsd }))}
          format={formatUsd}
        />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card title="Uso de herramientas">
          {tools.length === 0 ? (
            <Empty />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-mp-navy/40">
                  <th className="pb-2 font-semibold">Herramienta</th>
                  <th className="pb-2 text-right font-semibold">Usos</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t) => (
                  <tr key={t.name} className="border-t border-black/5">
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-mp-navy">{toolLabel(t.name)}</p>
                      <p className="font-mono text-[10px] text-mp-navy/40">{t.name}</p>
                      <div className="mt-1 h-1.5 rounded-full bg-mp-surface">
                        <div className="h-1.5 rounded-full bg-mp-navy" style={{ width: `${(t.count / maxToolCount) * 100}%` }} />
                      </div>
                    </td>
                    <td className="py-2 text-right font-semibold tabular-nums text-mp-navy">{t.count.toLocaleString("es-MX")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Por rol">
          {m.byRole.length === 0 ? (
            <Empty />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-mp-navy/40">
                  <th className="pb-2 font-semibold">Rol</th>
                  <th className="pb-2 text-right font-semibold">Consultas</th>
                  <th className="pb-2 text-right font-semibold">Costo prom.</th>
                  <th className="pb-2 text-right font-semibold">p50</th>
                </tr>
              </thead>
              <tbody>
                {m.byRole.map((r) => (
                  <tr key={r.role} className="border-t border-black/5 text-mp-navy">
                    <td className="py-2.5 font-semibold">{roleLabels[r.role] ?? r.role}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.runs.toLocaleString("es-MX")}</td>
                    <td className="py-2.5 text-right tabular-nums">{formatUsd(r.avgCostUsd)}</td>
                    <td className="py-2.5 text-right tabular-nums">{formatLatency(r.p50LatencyMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="mt-6">
        <Card title="Consultas recientes">
          {m.recent.length === 0 ? (
            <Empty />
          ) : (
            <div className="-mx-6 overflow-x-auto px-6">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-mp-navy/40">
                    <th className="pb-2 font-semibold">Fecha</th>
                    <th className="pb-2 font-semibold">Rol</th>
                    <th className="pb-2 font-semibold">Pregunta</th>
                    <th className="pb-2 font-semibold">Herramientas</th>
                    <th className="pb-2 text-right font-semibold">Latencia</th>
                    <th className="pb-2 text-right font-semibold">Costo</th>
                    <th className="pb-2 text-right font-semibold">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {m.recent.map((r) => (
                    <tr key={r.id} className="border-t border-black/5 align-top text-mp-navy">
                      <td className="whitespace-nowrap py-2.5 pr-3 text-xs text-mp-navy/60">{dateTime(r.createdAt)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-xs font-semibold">{roleLabels[r.role] ?? r.role}</td>
                      <td className="max-w-xs py-2.5 pr-3">
                        <p className="line-clamp-2" title={r.question}>
                          {r.question}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-mp-navy/60">
                        {r.toolCalls.length ? r.toolCalls.map(toolLabel).join(", ") : "—"}
                      </td>
                      <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{formatLatency(r.latencyMs)}</td>
                      <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{formatUsd(r.costUsd)}</td>
                      <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                        {r.error ? (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700" title={r.error}>
                            ✕ Error
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">✓ OK</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

function Kpi({ label, value, hint, dark = false }: { label: string; value: string; hint?: string; dark?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 shadow-sm sm:p-6 ${dark ? "bg-mp-navy text-white" : "bg-white"}`}>
      <p className={`text-xs font-semibold ${dark ? "text-white/60" : "text-mp-navy/50"}`}>{label}</p>
      <p className={`mt-2 text-xl font-bold tabular-nums sm:text-3xl ${dark ? "text-mp-gold" : "text-mp-navy"}`}>{value}</p>
      {hint && <p className={`mt-1 text-[11px] ${dark ? "text-white/40" : "text-mp-navy/40"}`}>{hint}</p>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm">
      <p className="mb-4 text-sm font-bold text-mp-navy">{title}</p>
      {children}
    </div>
  );
}

function Empty() {
  return <p className="text-sm text-mp-navy/50">Sin datos en este periodo.</p>;
}

interface BarDatum {
  key: string;
  label: string;
  value: number;
}

/** Single-series vertical bar chart in plain CSS. Hover (or focus) a bar to see its exact value. */
function BarChart({ title, data, format }: { title: string; data: BarDatum[]; format: (v: number) => string }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(0, ...data.map((d) => d.value));
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const shown = data.find((d) => d.key === active);
  // With many bars (30 days) only label every few to avoid collisions.
  const labelEvery = data.length > 14 ? Math.ceil(data.length / 7) : 1;

  return (
    <Card title={title}>
      <p className="-mt-2 mb-3 h-4 text-xs text-mp-navy/50">
        {shown ? (
          <>
            <span className="font-semibold text-mp-navy">{shown.label}:</span> {format(shown.value)}
          </>
        ) : (
          <>Total del periodo: {format(total)}</>
        )}
      </p>
      {data.length === 0 ? (
        <Empty />
      ) : (
        <>
          <div className="relative flex h-40 items-end gap-[2px] border-b border-black/10" onMouseLeave={() => setActive(null)}>
            {/* recessive gridlines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-black/5" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-black/5" />
            {data.map((d) => {
              const h = max > 0 ? (d.value / max) * 100 : 0;
              const isActive = active === d.key;
              return (
                <button
                  key={d.key}
                  type="button"
                  aria-label={`${d.label}: ${format(d.value)}`}
                  onMouseEnter={() => setActive(d.key)}
                  onFocus={() => setActive(d.key)}
                  onBlur={() => setActive(null)}
                  onClick={() => setActive(d.key)}
                  className="group flex h-full min-w-0 flex-1 items-end outline-none"
                >
                  <span
                    className={`block w-full rounded-t-[4px] transition-colors ${
                      isActive ? "bg-mp-gold" : "bg-mp-navy group-focus-visible:bg-mp-gold"
                    }`}
                    style={{ height: `${h}%`, minHeight: d.value > 0 ? 2 : 0 }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[2px]">
            {data.map((d, i) => (
              <span key={d.key} className="min-w-0 flex-1 truncate text-center text-[10px] text-mp-navy/40">
                {i % labelEvery === 0 ? d.label : ""}
              </span>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-mp-navy/40">Máximo diario: {format(max)}</p>
        </>
      )}
    </Card>
  );
}
