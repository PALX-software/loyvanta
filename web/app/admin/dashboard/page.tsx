"use client";

import Link from "next/link";
import { LoadingState, useApiResource } from "../../lib/resource";
import { BUCKET_HOURS, bucketLabel, hourlyBuckets, peakVisits } from "./hourlyBuckets";

interface StoreRank {
  storeId: string;
  name: string;
  category: string;
  location: string | null;
  visits: number;
  pointsIssued: number;
  engagement: number;
}

interface Metrics {
  totalMembers: number;
  totalStores: number;
  activeStores: number;
  occupancyRate: number;
  totalVisits: number;
  pointsIssued: number;
  pointsRedeemed: number;
  pointsValueMxn: number;
  conversionRate: number;
  topStores: StoreRank[];
  lowestStore: StoreRank | null;
  pendingStores: { id: string; name: string; category: string }[];
  hourlyTraffic: { hour: number; visits: number }[];
}


export default function AdminAnalyticsPage() {
  const resource = useApiResource<Metrics>("admin", "/admin/metrics");
  const metrics = resource.data;

  if (!metrics) {
    return <div className="p-10"><LoadingState resource={resource} label="las métricas" /></div>;
  }

  // Las 24 horas, en bloques de 2 horas que suman ambas; el pico se calcula sobre todas.
  const chartData = hourlyBuckets(metrics.hourlyTraffic);
  const peakValue = peakVisits(chartData);
  const maxVisits = Math.max(peakValue, 1);

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-xs font-bold tracking-wide text-mp-navy/40">PANEL DE CONTROL</p>
          <h1 className="mt-1 text-3xl font-bold text-mp-navy">Vista General</h1>
          <p className="mt-2 max-w-lg text-sm text-mp-navy/60">
            Bienvenido, Admin. Aquí tienes la inteligencia en tiempo real de tu Plaza Loyvanta.
          </p>
        </div>
        <div className="flex shrink-0 gap-3">
          <Link
            href="/admin/dashboard/reportes"
            className="rounded-lg border border-black/10 bg-white px-4 py-2.5 text-xs font-bold tracking-wide text-mp-navy hover:bg-black/5"
          >
            GENERAR REPORTE MENSUAL
          </Link>
          <Link
            href="/admin/dashboard/campanas"
            className="rounded-lg bg-mp-navy px-4 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-mp-navy-light"
          >
            + NUEVA CAMPAÑA
          </Link>
        </div>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon="📈"
          label="Tráfico Peatonal"
          value={metrics.totalVisits.toLocaleString("es-MX")}
          hint="Visitas registradas en el ecosistema"
        />
        <StatCard
          icon="🔄"
          label="Tasa de Conversión"
          value={`${(metrics.conversionRate * 100).toFixed(1)}%`}
          hint="Puntos canjeados / emitidos"
        />
        <StatCard
          icon="🏬"
          label="Locatarios Activos"
          value={`${metrics.activeStores}`}
          hint={`${Math.round(metrics.occupancyRate * 100)}% de ocupación del programa`}
        />
        <StatCard
          icon="💎"
          label="Puntos Emitidos"
          value={metrics.pointsIssued.toLocaleString("es-MX")}
          hint={`Valor: $${metrics.pointsValueMxn.toLocaleString("es-MX")} MXN`}
        />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="text-sm font-bold text-mp-navy">Inteligencia de Afluencia</h2>
          <p className="mt-1 text-xs text-mp-navy/50">Horas pico y densidad de tráfico por zona.</p>

          <div className="mt-8 flex items-end justify-between gap-1.5" style={{ height: 160 }}>
            {chartData.map(({ start, visits }) => {
              const isPeak = visits === peakValue && peakValue > 0;
              const heightPct = Math.max((visits / maxVisits) * 100, 4);
              return (
                <div
                  key={start}
                  className="flex flex-1 flex-col items-center justify-end gap-2"
                  style={{ height: "100%" }}
                  title={`${bucketLabel(start)}–${String(start + BUCKET_HOURS - 1).padStart(2, "0")}:59 · ${visits.toLocaleString("es-MX")} visitas`}
                >
                  {isPeak && <span className="text-[10px] font-bold text-mp-gold-dark">Pico</span>}
                  <div
                    className={`w-full rounded-t-md ${isPeak ? "bg-mp-gold-dark" : "bg-mp-surface"}`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between gap-1.5 text-[10px] text-mp-navy/60">
            {chartData.map(({ start }) => (
              <span key={start} className="flex-1 text-center">{bucketLabel(start)}</span>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-mp-navy/60">Cada barra suma 2 horas.</p>

          <div className="mt-6 flex gap-5 text-xs text-mp-navy/60">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-mp-gold-dark" /> Horas de saturación crítica</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-mp-surface" /> Tráfico nominal</span>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="text-sm font-bold text-mp-navy">🔔 Alertas para revisar</h2>
          <div className="mt-4 space-y-3">
            {metrics.lowestStore && (
              <Alert
                color="border-red-500"
                label="RENDIMIENTO BAJO"
                title={`"${metrics.lowestStore.name}"`}
                description={`${metrics.lowestStore.visits} visitas registradas · ${metrics.lowestStore.pointsIssued} pts emitidos`}
              />
            )}
            {metrics.pendingStores.length > 0 && (
              <Alert
                color="border-mp-gold"
                label="NUEVA SOLICITUD"
                title={metrics.pendingStores[0].name}
                description="Solicitó unirse al programa de la plaza."
              />
            )}
            <Alert
              color="border-mp-navy"
              label="REPORTE LISTO"
              title="Análisis de Fin de Semana"
              description="Consulta el resumen financiero del programa."
            />
          </div>
          <Link href="/admin/dashboard/reportes" className="mt-4 block text-xs font-semibold text-mp-blue hover:underline">
            Ver todas las notificaciones
          </Link>
        </div>
      </div>

      <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-mp-navy">Ranking de Locatarios</h2>
            <p className="mt-1 text-xs text-mp-navy/50">Líderes en engagement y generación de valor Loyvanta.</p>
          </div>
        </div>

        <table className="mt-5 w-full text-left text-sm">
          <thead>
            <tr className="text-xs font-semibold text-mp-navy/40">
              <th className="pb-2">Puesto</th>
              <th className="pb-2">Locatario</th>
              <th className="pb-2">Categoría</th>
              <th className="pb-2">Engagement</th>
              <th className="pb-2">Puntos Gen.</th>
              <th className="pb-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {metrics.topStores.map((s, i) => (
              <tr key={s.storeId} className="border-t border-black/5">
                <td className="py-3 font-mono text-mp-navy/30">{(i + 1).toString().padStart(2, "0")}</td>
                <td className="py-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mp-navy text-[11px] font-bold text-mp-gold">
                      {s.name.slice(0, 2).toUpperCase()}
                    </span>
                    <div>
                      <p className="font-semibold text-mp-navy">{s.name}</p>
                      <p className="text-xs text-mp-navy/40">{s.location ?? "—"}</p>
                    </div>
                  </div>
                </td>
                <td className="py-3 text-mp-navy/70">{s.category}</td>
                <td className="py-3 font-semibold text-mp-navy">{s.engagement}%</td>
                <td className="py-3 text-mp-navy/70">{s.pointsIssued.toLocaleString("es-MX")}</td>
                <td className="py-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      s.engagement >= 90 ? "bg-mp-gold/20 text-mp-gold-dark" : "bg-black/5 text-mp-navy/60"
                    }`}
                  >
                    {s.engagement >= 90 ? "ALTO ENGAGEMENT" : "ACTIVO"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-3">
        <Link
          href="/admin/dashboard/locatarios/nuevo"
          className="rounded-2xl bg-mp-navy p-6 text-white shadow-sm transition hover:bg-mp-navy-light"
        >
          <span className="text-2xl">🏬</span>
          <p className="mt-3 font-bold">Añadir Locatario</p>
          <p className="mt-1 text-xs text-white/60">Integra un nuevo comercio al ecosistema Loyvanta.</p>
        </Link>

        <Link href="/admin/dashboard/ajustes" className="rounded-2xl bg-white p-6 shadow-sm transition hover:bg-black/5">
          <p className="font-bold text-mp-navy">Configuración</p>
          <p className="mt-1 text-xs text-mp-navy/50">Ajusta los parámetros globales de la plaza y el programa de puntos.</p>
          <p className="mt-3 text-xs font-semibold text-mp-blue">Ir a Ajustes →</p>
        </Link>

        <div className="rounded-2xl border-2 border-dashed border-black/10 p-6 text-center text-mp-navy/40">
          <p className="text-2xl">⬆</p>
          <p className="mt-3 text-sm font-bold">Importar Datos de Tráfico</p>
          <p className="mt-1 text-xs">Archivos CSV o integraciones API externas.</p>
        </div>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, hint }: { icon: string; label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-mp-navy/50">{label}</p>
        <span>{icon}</span>
      </div>
      <p className="mt-2 text-2xl font-bold text-mp-navy">{value}</p>
      <p className="mt-1 text-[11px] text-mp-navy/40">{hint}</p>
    </div>
  );
}

function Alert({ color, label, title, description }: { color: string; label: string; title: string; description: string }) {
  return (
    <div className={`border-l-4 ${color} rounded-r-lg bg-mp-surface py-2.5 pl-3 pr-2`}>
      <p className="text-[10px] font-bold tracking-wide text-mp-navy/50">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-mp-navy">{title}</p>
      <p className="mt-0.5 text-xs text-mp-navy/50">{description}</p>
    </div>
  );
}
