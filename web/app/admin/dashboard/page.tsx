"use client";

import Link from "next/link";
import PageHeader from "../../components/portal/PageHeader";
import { card, focusRing, insetCard, page, sectionTitle, tableHead, textLink } from "../../components/portal/styles";
import { LoadingState, useApiResource } from "../../lib/resource";
import { BUCKET_HOURS, bucketLabel, hourlyBuckets, peakVisits } from "./hourlyBuckets";

interface StoreRank {
  storeId: string;
  name: string;
  category: string;
  location: string | null;
  visits: number;
  pointsIssued: number;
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

const number = (value: number) => value.toLocaleString("es-MX");
const percent = (part: number, total: number) => `${total > 0 ? ((part / total) * 100).toFixed(1) : "0.0"}%`;

export default function AdminAnalyticsPage() {
  const resource = useApiResource<Metrics>("admin", "/admin/metrics");
  const metrics = resource.data;

  if (!metrics) {
    return (
      <div className={page}>
        <PageHeader title="Vista general" />
        <LoadingState resource={resource} label="las métricas" />
      </div>
    );
  }

  // Las 24 horas, en bloques de 2 horas que suman ambas; el pico se calcula sobre todas.
  const chartData = hourlyBuckets(metrics.hourlyTraffic);
  const peakValue = peakVisits(chartData);
  const maxVisits = Math.max(peakValue, 1);
  const inactive = metrics.pendingStores;

  return (
    <div className={page}>
      <PageHeader title="Vista general" />

      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Visitas registradas" value={number(metrics.totalVisits)} hint={`Socios inscritos: ${number(metrics.totalMembers)}`} />
        <StatCard label="Tasa de canje" value={`${(metrics.conversionRate * 100).toFixed(1)}%`} hint="Puntos canjeados entre emitidos" />
        <StatCard label="Locatarios activos" value={number(metrics.activeStores)} hint={`${Math.round(metrics.occupancyRate * 100)}% de los locales dados de alta`} />
        <StatCard label="Puntos emitidos" value={number(metrics.pointsIssued)} hint={`Valor aproximado: $${number(metrics.pointsValueMxn)} MXN`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <section aria-labelledby="visitas" className={`flex min-w-0 flex-col gap-6 p-6 ${card}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="visitas" className={sectionTitle}>Visitas por hora</h2>
            <p className="text-body-md text-lv-on-surface-variant">Cada barra suma {BUCKET_HOURS} horas</p>
          </div>
          <ul className="flex h-56 items-stretch justify-between gap-1 sm:gap-2">
            {chartData.map(({ start, visits }) => {
              const isPeak = visits === peakValue && peakValue > 0;
              const range = `${bucketLabel(start)}–${String(start + BUCKET_HOURS - 1).padStart(2, "0")}:59`;
              return (
                <li key={start} title={`${range} · ${number(visits)} visitas`} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-body-sm text-lv-on-surface-variant">
                  <span className="sr-only">{range}: {number(visits)} visitas{isPeak ? ", hora pico" : ""}</span>
                  <span aria-hidden className="flex min-h-0 w-full flex-1 flex-col items-center justify-end gap-1">
                    {isPeak && <span className="whitespace-nowrap text-label-sm text-lv-on-secondary-container">Pico</span>}
                    {/* El 85 % deja lugar para la etiqueta sobre la barra más alta. */}
                    <span className="w-full max-w-10 rounded-t-lv-sm bg-lv-primary" style={{ height: `${Math.max((visits / maxVisits) * 85, 1)}%` }} />
                  </span>
                  <span aria-hidden className="tabular-nums">{String(start).padStart(2, "0")}</span>
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-labelledby="revisar" className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 id="revisar" className={sectionTitle}>Para revisar</h2>
          <ul className="flex flex-col gap-3">
            {metrics.lowestStore && (
              <ReviewItem
                title={`Menos puntos otorgados: ${metrics.lowestStore.name}`}
                description={`${number(metrics.lowestStore.pointsIssued)} pts y ${number(metrics.lowestStore.visits)} visitas, entre los locales con actividad.`}
                href="/admin/dashboard/locatarios"
              />
            )}
            {inactive.length > 0 && (
              <ReviewItem
                title={inactive.length === 1 ? `Local inactivo: ${inactive[0].name}` : `Locales inactivos: ${number(inactive.length)}`}
                description="Puedes activarlos desde Locatarios."
                href="/admin/dashboard/locatarios"
              />
            )}
            <ReviewItem
              title="Reportes"
              description="Puntos emitidos, canjeados y en circulación."
              href="/admin/dashboard/reportes"
            />
          </ul>
          <Link href="/admin/dashboard/alertas" className={`mt-auto self-start ${textLink}`}>Ver alertas de actividad</Link>
        </section>
      </div>

      <section aria-labelledby="ranking" className="flex flex-col gap-4">
        <h2 id="ranking" className={sectionTitle}>Ranking de locatarios</h2>
        <div className={`overflow-hidden ${card}`}>
          {metrics.topStores.length === 0 ? (
            <p className="p-6 text-body-md text-lv-on-surface-variant">Todavía no hay compras registradas en la plaza.</p>
          ) : (
            <table className="w-full text-left">
              <thead className={tableHead}>
                <tr>
                  <th scope="col" className="px-3 py-3 sm:px-6">Puesto</th>
                  <th scope="col" className="px-2 py-3 sm:px-4">Locatario</th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">Categoría</th>
                  <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Participación</th>
                  <th scope="col" className="px-3 py-3 text-right sm:px-6">Puntos otorgados</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-lv-outline-variant text-body-md">
                {metrics.topStores.map((s, i) => (
                  <tr key={s.storeId}>
                    <td className="px-3 py-4 tabular-nums text-lv-on-surface-variant sm:px-6">{i + 1}</td>
                    <td className="px-2 py-4 sm:px-4">
                      <p className="text-title-sm text-lv-on-surface wrap-break-word">{s.name}</p>
                      {s.location && <p className="text-body-sm text-lv-on-surface-variant">{s.location}</p>}
                      <p className="text-body-sm text-lv-on-surface-variant md:hidden">{s.category} · {percent(s.pointsIssued, metrics.pointsIssued)} de los puntos</p>
                    </td>
                    <td className="hidden px-4 py-4 text-lv-on-surface-variant md:table-cell">{s.category}</td>
                    <td className="hidden px-4 py-4 text-right tabular-nums md:table-cell">{percent(s.pointsIssued, metrics.pointsIssued)}</td>
                    <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-mono-md text-lv-primary sm:px-6">{number(s.pointsIssued)} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <p className="hidden text-body-md text-lv-on-surface-variant md:block">La participación es la parte de los puntos emitidos en la plaza que otorgó cada local.</p>
      </section>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className={`flex flex-col gap-1 p-6 ${card}`}>
      <p className="text-body-md text-lv-on-surface-variant">{label}</p>
      <p className="font-display text-headline-lg tabular-nums text-lv-on-surface">{value}</p>
      <p className="text-body-md text-lv-on-surface-variant">{hint}</p>
    </div>
  );
}

function ReviewItem({ title, description, href }: { title: string; description: string; href: string }) {
  return (
    <li>
      <Link href={href} className={`block p-4 transition-colors duration-150 ease-state-change hover:bg-lv-surface-container ${insetCard} ${focusRing}`}>
        <span className="block text-title-sm text-lv-on-surface wrap-anywhere">{title}</span>
        <span className="block text-body-md text-lv-on-surface-variant">{description}</span>
      </Link>
    </li>
  );
}
