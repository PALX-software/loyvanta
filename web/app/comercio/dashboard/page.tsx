"use client";

import Link from "next/link";
import { fileUrl } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";

interface Analytics {
  storeName: string;
  tagline: string | null;
  perks: string[];
  rating: number | null;
  reviewCount: number | null;
  logoUrl: string | null;
  visits: number;
  uniqueCustomers: number;
  repeatCustomers: number;
  repeatRate: number;
  pointsIssued: number;
  pointsRedeemed: number;
  promotionRedemptions: number;
  weeklyVisits: { day: string; visits: number }[];
  profileCompleteness: number;
  activePromotions: number;
}

interface Promotion {
  id: string;
  title: string;
  description: string;
  pointsCost: number;
  active: boolean;
  expiresAt: string;
  redemptions: number;
}

export default function ComercioAnalyticsPage() {
  const resource = useApiResource<Analytics>("retailer", "/retailer/analytics");
  const promotionsResource = useApiResource<Promotion[]>("retailer", "/retailer/promotions");
  const analytics = resource.data;
  const promotions = promotionsResource.data ?? [];

  if (!analytics) {
    return <div className="p-10"><LoadingState resource={resource} label="tus analíticas" className="text-black" /></div>;
  }

  const maxWeekly = Math.max(...analytics.weeklyVisits.map((d) => d.visits), 1);

  const nextSteps = [
    {
      icon: "👤",
      title: "Completa tu perfil",
      description: `Tu perfil está al ${analytics.profileCompleteness}%. Agrega fotos de local para mejorar la conversión.`,
      show: analytics.profileCompleteness < 100,
    },
    {
      icon: "⚡",
      title: "Lanza tu primera campaña",
      description: "Aún no tienes promociones activas. Crea una oferta para atraer más canjes.",
      show: analytics.activePromotions === 0,
    },
    {
      icon: "👥",
      title: "Analiza tu Audiencia",
      description: `${Math.round(analytics.repeatRate)}% de tus clientes son recurrentes. Lánzales una promoción exclusiva de lealtad.`,
      show: true,
    },
  ].filter((s) => s.show);

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold uppercase tracking-wide">Resumen de Métricas</h1>
        <span className="text-xs text-black/40">Histórico</span>
      </div>

      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Puntos Canjeados" value={analytics.pointsRedeemed.toLocaleString("es-MX")} progress={Math.min((analytics.pointsRedeemed / Math.max(analytics.pointsIssued, 1)) * 100, 100)} />
        <MetricCard label="Clientes Recurrentes" value={`${analytics.repeatRate.toFixed(1)}%`} progress={analytics.repeatRate} />
        <MetricCard label="Canjes de Promos" value={analytics.promotionRedemptions.toLocaleString("es-MX")} progress={Math.min(analytics.promotionRedemptions * 10, 100)} />
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-black/40">Rating de Marca</p>
          <p className="mt-2 flex items-center gap-1.5 text-2xl font-bold">
            {analytics.rating ? analytics.rating.toFixed(1) : "—"} <span className="text-mp-gold">★</span>
          </p>
          <p className="mt-1 text-[11px] text-black/40">
            {analytics.reviewCount ? `Basado en ${analytics.reviewCount.toLocaleString("es-MX")} reseñas` : "Sin reseñas aún"}
          </p>
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="text-sm font-bold uppercase tracking-wide">Insights de Audiencia</h2>
          <p className="mt-1 text-xs text-black/40">Visitas registradas por día de la semana, de lunes a domingo (hora del centro de México).</p>

          <div className="mt-8 flex items-end justify-between gap-4" style={{ height: 160 }}>
            {analytics.weeklyVisits.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center justify-end gap-2" style={{ height: "100%" }}>
                <div className="w-full rounded-t-md bg-black" style={{ height: `${Math.max((d.visits / maxWeekly) * 100, 4)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-black/40">
            {analytics.weeklyVisits.map((d) => (
              <span key={d.day} className="flex-1 text-center">{d.day}</span>
            ))}
          </div>
          <div className="mt-5 flex items-center gap-2 text-xs text-black/60">
            <span className="h-2.5 w-2.5 rounded-sm bg-black" /> Visitas
          </div>
        </div>

        <div className="rounded-2xl bg-black p-6 text-white shadow-sm">
          {analytics.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={fileUrl(analytics.logoUrl) ?? undefined} alt="" className="h-16 w-16 rounded-lg object-cover" />
          )}
          <p className="mt-4 text-xl font-bold uppercase tracking-wide">{analytics.storeName}</p>
          <p className="text-xs text-white/50">{analytics.tagline}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {analytics.perks.map((p) => (
              <span key={p} className="rounded-md bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide">
                {p}
              </span>
            ))}
          </div>
          <Link
            href="/comercio/dashboard/perfil"
            className="mt-6 block rounded-lg border border-white/20 py-2.5 text-center text-xs font-bold tracking-wide hover:bg-white/10"
          >
            EDITAR PERFIL DE MARCA
          </Link>
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide">Gestión de Campañas</h2>
            <Link
              href="/comercio/dashboard/promotions"
              className="rounded-lg bg-black px-4 py-2 text-xs font-bold tracking-wide text-white hover:bg-black/80"
            >
              + NUEVA PROMO
            </Link>
          </div>

          <div className="mt-5 space-y-3">
            {!promotionsResource.data && <LoadingState resource={promotionsResource} label="tus campañas" className="text-black" />}
            {promotionsResource.data?.length === 0 && <p className="text-sm text-black/40">Aún no has creado campañas.</p>}
            {promotions.slice(0, 3).map((p) => (
              <div key={p.id} className={`border-l-4 ${p.active ? "border-mp-gold" : "border-black"} rounded-r-lg bg-mp-surface p-4`}>
                <p className="font-semibold">{p.title}</p>
                <p className="mt-0.5 text-xs text-black/50">
                  {p.active ? "Activa" : "Pausada"} · {p.redemptions.toLocaleString("es-MX")} canjes
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-mp-surface p-6">
          <h2 className="text-sm font-bold uppercase tracking-wide">✨ Próximos Pasos</h2>
          <div className="mt-4 space-y-3">
            {nextSteps.map((s) => (
              <div key={s.title} className="flex gap-3 rounded-xl bg-white p-4 shadow-sm">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-black text-sm text-white">
                  {s.icon}
                </span>
                <div>
                  <p className="text-sm font-bold">{s.title}</p>
                  <p className="mt-0.5 text-xs text-black/50">{s.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, value, progress }: { label: string; value: string; progress: number }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-black/40">{label}</p>
      <p className="mt-2 text-2xl font-bold">{value}</p>
      <div className="mt-3 h-1.5 rounded-full bg-black/10">
        <div className="h-1.5 rounded-full bg-black" style={{ width: `${Math.max(Math.min(progress, 100), 4)}%` }} />
      </div>
    </div>
  );
}
