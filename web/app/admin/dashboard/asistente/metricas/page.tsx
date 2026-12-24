"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLatency, formatUsd, toolLabel } from "../../../../components/AssistantChat";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, errorPill, filterButton, focusRing, greenPill, page, sectionTitle, textLink } from "../../../../components/portal/styles";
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
  retailer: "Locatario",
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
    <div className={page}>
      <div>
        <Link href="/admin/dashboard/asistente" className={textLink}>Volver al asistente</Link>
        <PageHeader
          title="Métricas del asistente"
          description="Uso, latencia, costo y herramientas del Asistente Loyvanta."
          action={
            <div className="flex gap-2" role="group" aria-label="Periodo">
              {PERIODS.map((p) => (
                <button key={p} type="button" onClick={() => setDays(p)} aria-pressed={days === p} className={filterButton(days === p)}>
                  {p} días
                </button>
              ))}
            </div>
          }
        />
      </div>

      {loading && <p role="status" className="text-body-md text-lv-on-surface-variant">Cargando las métricas…</p>}

      {!loading && result && "error" in result && (
        <div className={`p-8 text-center ${card}`}>
          <h2 className={sectionTitle}>
            {result.unavailable ? "El asistente aún no está disponible" : "No se pudieron cargar las métricas"}
          </h2>
          <p className="mt-1 text-body-md text-lv-on-surface-variant">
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
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-6 xl:grid-cols-4">
        <Kpi label="Consultas" value={m.runs.toLocaleString("es-MX")} hint={`Últimos ${m.days} días`} />
        <Kpi label="Tasa de error" value={pct(m.errorRate)} hint={`${Math.round(m.errorRate * m.runs)} con error`} />
        <Kpi label="Latencia p50 / p95" value={formatLatency(m.p50LatencyMs)} hint={`p95: ${formatLatency(m.p95LatencyMs)}`} />
        <Kpi label="Aciertos de caché" value={pct(m.cacheHitRate)} hint="Tokens de entrada servidos desde caché" />
        <Kpi label="Costo total" value={formatUsd(m.totalCostUsd)} hint="USD en el periodo" />
        <Kpi label="Costo promedio" value={formatUsd(m.avgCostUsd)} hint="USD por consulta" />
        <Kpi label="Tokens entrada (prom.)" value={Math.round(m.avgInputTokens).toLocaleString("es-MX")} />
        <Kpi label="Tokens salida (prom.)" value={Math.round(m.avgOutputTokens).toLocaleString("es-MX")} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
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

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Uso de herramientas">
          {tools.length === 0 ? (
            <Empty />
          ) : (
            <table className="w-full text-body-md">
              <thead>
                <tr className="text-left text-label-md text-lv-on-surface-variant">
                  <th scope="col" className="pb-2">Herramienta</th>
                  <th scope="col" className="pb-2 pl-4 text-right">Usos</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t) => (
                  <tr key={t.name} className="border-t border-lv-outline-variant">
                    <td className="py-2 pr-3">
                      <p className="text-title-sm text-lv-on-surface">{toolLabel(t.name)}</p>
                      <p className="font-mono text-mono-sm text-lv-on-surface-variant">{t.name}</p>
                      <div className="mt-1 h-2 overflow-hidden rounded-lv-full bg-lv-surface-container-highest">
                        <div className="h-full rounded-lv-full bg-lv-primary" style={{ width: `${(t.count / maxToolCount) * 100}%` }} />
                      </div>
                    </td>
                    <td className="py-2 pl-4 text-right tabular-nums text-lv-on-surface">{t.count.toLocaleString("es-MX")}</td>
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
            <div className="-mx-6 overflow-x-auto px-6">
            <table className="w-full text-body-md">
              <thead>
                <tr className="text-left text-label-md text-lv-on-surface-variant">
                  <th scope="col" className="pb-2">Rol</th>
                  <th scope="col" className="pb-2 pl-2 text-right sm:pl-4">Consultas</th>
                  <th scope="col" className="pb-2 pl-2 text-right sm:pl-4">Costo prom.</th>
                  <th scope="col" className="pb-2 pl-2 text-right sm:pl-4">p50</th>
                </tr>
              </thead>
              <tbody>
                {m.byRole.map((r) => (
                  <tr key={r.role} className="border-t border-lv-outline-variant text-lv-on-surface">
                    <td className="py-3">{roleLabels[r.role] ?? r.role}</td>
                    <td className="py-3 pl-2 text-right sm:pl-4 tabular-nums">{r.runs.toLocaleString("es-MX")}</td>
                    <td className="py-3 pl-2 text-right sm:pl-4 tabular-nums">{formatUsd(r.avgCostUsd)}</td>
                    <td className="py-3 pl-2 text-right sm:pl-4 tabular-nums">{formatLatency(r.p50LatencyMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </Card>
      </div>

      <div>
        <Card title="Consultas recientes">
          {m.recent.length === 0 ? (
            <Empty />
          ) : (
            <div className="-mx-6 overflow-x-auto px-6">
              <table className="w-full min-w-[720px] text-body-md">
                <thead>
                  <tr className="text-left text-label-md text-lv-on-surface-variant">
                    <th scope="col" className="pb-2">Fecha</th>
                    <th scope="col" className="pb-2">Rol</th>
                    <th scope="col" className="pb-2">Pregunta</th>
                    <th scope="col" className="pb-2">Herramientas</th>
                    <th scope="col" className="pb-2 pl-4 text-right">Latencia</th>
                    <th scope="col" className="pb-2 pl-4 text-right">Costo</th>
                    <th scope="col" className="pb-2 pl-4 text-right">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {m.recent.map((r) => (
                    <tr key={r.id} className="border-t border-lv-outline-variant align-top text-lv-on-surface">
                      <td className="whitespace-nowrap py-3 pr-3 text-lv-on-surface-variant">{dateTime(r.createdAt)}</td>
                      <td className="whitespace-nowrap py-3 pr-3">{roleLabels[r.role] ?? r.role}</td>
                      <td className="max-w-xs py-3 pr-3">
                        <p className="line-clamp-2" title={r.question}>
                          {r.question}
                        </p>
                      </td>
                      <td className="py-3 pr-3 text-lv-on-surface-variant">
                        {r.toolCalls.length ? r.toolCalls.map(toolLabel).join(", ") : "—"}
                      </td>
                      <td className="whitespace-nowrap py-3 pl-4 text-right tabular-nums">{formatLatency(r.latencyMs)}</td>
                      <td className="whitespace-nowrap py-3 pl-4 text-right tabular-nums">{formatUsd(r.costUsd)}</td>
                      <td className="whitespace-nowrap py-3 pl-4 text-right">
                        {r.error ? (
                          <span className={errorPill} title={r.error}>
                            Error
                          </span>
                        ) : (
                          <span className={greenPill}>Correcta</span>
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

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={`flex flex-col gap-1 p-5 sm:p-6 ${card}`}>
      <p className="text-body-md text-lv-on-surface-variant">{label}</p>
      <p className="font-display text-headline-md tabular-nums text-lv-on-surface">{value}</p>
      {hint && <p className="text-body-md text-lv-on-surface-variant">{hint}</p>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={`min-w-0 p-6 ${card}`}>
      <h2 className={`mb-4 ${sectionTitle}`}>{title}</h2>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="text-body-md text-lv-on-surface-variant">Sin datos en este periodo.</p>;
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
      <p className="-mt-2 mb-3 min-h-5 text-body-md text-lv-on-surface-variant">
        {shown ? (
          <>
            <span className="text-lv-on-surface">{shown.label}:</span> {format(shown.value)}
          </>
        ) : (
          <>Total del periodo: {format(total)}</>
        )}
      </p>
      {data.length === 0 ? (
        <Empty />
      ) : (
        <>
          <div className="relative flex h-40 items-end gap-[2px] border-b border-lv-outline-variant" onMouseLeave={() => setActive(null)}>
            {/* recessive gridlines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-lv-outline-variant" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-lv-outline-variant" />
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
                  className={`flex h-full min-w-0 flex-1 items-end ${focusRing}`}
                >
                  <span
                    className={`block w-full rounded-t-lv-sm transition-colors ${
                      isActive ? "bg-lv-outline" : "bg-lv-primary"
                    }`}
                    style={{ height: `${h}%`, minHeight: d.value > 0 ? 2 : 0 }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[2px]">
            {data.map((d, i) => (
              <span key={d.key} className="min-w-0 flex-1 truncate text-center text-body-sm text-lv-on-surface-variant">
                {i % labelEvery === 0 ? d.label : ""}
              </span>
            ))}
          </div>
          <p className="mt-2 text-body-sm text-lv-on-surface-variant">Máximo diario: {format(max)}</p>
        </>
      )}
    </Card>
  );
}
