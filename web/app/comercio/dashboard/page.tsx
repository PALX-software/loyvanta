"use client";

import Link from "next/link";
import PageHeader from "../../components/portal/PageHeader";
import PromotionStatus from "../../components/portal/PromotionStatus";
import { amberPill, card, outlineButton, page, primaryButton, sectionTitle, textLink } from "../../components/portal/styles";
import { LoadingState, useApiResource } from "../../lib/resource";
import StoreCard from "./StoreCard";

interface Analytics {
  storeName: string;
  tagline: string | null;
  perks: string[];
  logoUrl: string | null;
  visits: number;
  uniqueCustomers: number;
  /** Solo Plan Pro; null si el plan del local no lo incluye. */
  repeatCustomers: number | null;
  repeatRate: number | null;
  pointsIssued: number;
  pointsRedeemed: number;
  promotionRedemptions: number;
  /** Solo Plan Pro, igual que la recompra. */
  weeklyVisits: { day: string; visits: number }[] | null;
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

const number = (value: number) => value.toLocaleString("es-MX");

export default function ComercioAnalyticsPage() {
  const resource = useApiResource<Analytics>("retailer", "/retailer/analytics");
  const promotions = useApiResource<Promotion[]>("retailer", "/retailer/promotions");
  const analytics = resource.data;

  if (!analytics) {
    return (
      <div className={page}>
        <PageHeader title="Analíticas" />
        <LoadingState resource={resource} label="tus analíticas" />
      </div>
    );
  }

  const maxWeekly = Math.max(...(analytics.weeklyVisits ?? []).map((d) => d.visits), 1);
  const missingProfile = [!analytics.logoUrl && "tu logotipo", !analytics.tagline && "tu lema"].filter(Boolean).join(" y ");

  const nextSteps = [
    {
      title: "Completa tu perfil",
      description: `Agrega ${missingProfile} a los datos de tu marca.`,
      href: "/comercio/dashboard/perfil",
      action: "Ir a Perfil de marca",
      show: missingProfile !== "",
    },
    {
      title: "Lanza una promoción",
      description: "No tienes promociones activas. Crea una oferta con costo en puntos.",
      href: "/comercio/dashboard/promotions",
      action: "Ir a Promociones",
      show: analytics.activePromotions === 0,
    },
    {
      title: "Analiza tu audiencia",
      description: analytics.repeatRate === null
        ? `Tienes ${number(analytics.uniqueCustomers)} ${analytics.uniqueCustomers === 1 ? "cliente único" : "clientes únicos"}. Pregunta al asistente cómo van tus visitas.`
        : `${Math.round(analytics.repeatRate)}% de tus clientes son recurrentes. Pregunta al asistente qué más puedes saber de ellos.`,
      href: "/comercio/dashboard/asistente",
      action: "Ir al Asistente",
      show: true,
    },
  ].filter((s) => s.show);

  return (
    <div className={page}>
      <PageHeader title="Analíticas" />

      <section aria-labelledby="metricas" className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 id="metricas" className={sectionTitle}>Resumen de métricas</h2>
          <span className={amberPill}>Histórico</span>
        </div>
        <div className="grid gap-6 sm:grid-cols-3">
          <MetricCard label="Puntos canjeados" value={number(analytics.pointsRedeemed)} detail={`Otorgaste ${number(analytics.pointsIssued)} pts`} />
          {analytics.repeatRate === null || analytics.repeatCustomers === null ? (
            <MetricCard label="Clientes únicos" value={number(analytics.uniqueCustomers)} detail={`Visitas registradas: ${number(analytics.visits)}`} />
          ) : (
            <MetricCard label="Clientes recurrentes" value={`${analytics.repeatRate.toFixed(1)}%`} detail={`${number(analytics.repeatCustomers)} de ${number(analytics.uniqueCustomers)} clientes`} />
          )}
          <MetricCard label="Canjes de promociones" value={number(analytics.promotionRedemptions)} detail={`Promociones activas: ${number(analytics.activePromotions)}`} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="visitas" className={`flex flex-col gap-6 p-6 ${card}`}>
          <div className="flex flex-col gap-1">
            <h2 id="visitas" className={sectionTitle}>Visitas por día de la semana</h2>
            <p className="text-body-md text-lv-on-surface-variant">
              {analytics.weeklyVisits
                ? "Todas las visitas registradas, en hora del centro de México."
                : "Con el Plan Pro ves qué días recibes más visitas y cuántos de tus clientes regresan. Tus datos se siguen guardando."}
            </p>
          </div>
          {!analytics.weeklyVisits && <Link href="/comercio/dashboard/elite" className={`self-start ${outlineButton}`}>Ver Plan Pro</Link>}
          {analytics.weeklyVisits && <ul className="flex h-52 items-stretch justify-between gap-2 sm:gap-4">
            {analytics.weeklyVisits.map((d) => (
              <li key={d.day} className="flex flex-1 flex-col items-center gap-2 text-body-sm text-lv-on-surface-variant">
                <span className="sr-only">{d.day}: {number(d.visits)} visitas</span>
                <span aria-hidden className="flex min-h-0 w-full flex-1 flex-col items-center justify-end gap-1">
                  <span className="tabular-nums">{number(d.visits)}</span>
                  {/* El 85 % deja lugar para el número sobre la barra más alta. */}
                  <span className="w-full max-w-12 rounded-t-lv-sm bg-lv-primary" style={{ height: `${Math.max((d.visits / maxWeekly) * 85, 1)}%` }} />
                </span>
                <span aria-hidden>{d.day}</span>
              </li>
            ))}
          </ul>}
        </section>

        <section aria-label="Tu marca" className={`flex flex-col justify-between gap-6 p-6 ${card}`}>
          <StoreCard name={analytics.storeName} logoUrl={analytics.logoUrl} tagline={analytics.tagline} perks={analytics.perks} />
          <Link href="/comercio/dashboard/perfil" className={outlineButton}>Editar perfil de marca</Link>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="promociones" className={`flex flex-col gap-4 p-6 ${card}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="promociones" className={sectionTitle}>Tus promociones</h2>
            <Link href="/comercio/dashboard/promotions" className={primaryButton}>Nueva promoción</Link>
          </div>
          {!promotions.data && <LoadingState resource={promotions} label="tus promociones" />}
          {promotions.data?.length === 0 && <p className="text-body-md text-lv-on-surface-variant">Aún no has creado promociones.</p>}
          <ul className="divide-y divide-lv-outline-variant">
            {promotions.data?.slice(0, 3).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-title-sm text-lv-on-surface wrap-anywhere">{p.title}</p>
                  <p className="text-body-sm text-lv-on-surface-variant">{number(p.redemptions)} {p.redemptions === 1 ? "canje" : "canjes"}</p>
                </div>
                <PromotionStatus promotion={p} />
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="pasos" className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 id="pasos" className={sectionTitle}>Próximos pasos</h2>
          <ul className="divide-y divide-lv-outline-variant">
            {nextSteps.map((s) => (
              <li key={s.title} className="flex flex-col items-start gap-1 py-3 first:pt-0">
                <p className="text-title-sm text-lv-on-surface">{s.title}</p>
                <p className="text-body-md text-lv-on-surface-variant">{s.description}</p>
                <Link href={s.href} className={textLink}>{s.action}</Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className={`flex flex-col gap-1 p-6 ${card}`}>
      <p className="text-body-md text-lv-on-surface-variant">{label}</p>
      <p className="font-display text-headline-lg tabular-nums text-lv-on-surface">{value}</p>
      <p className="text-body-md text-lv-on-surface-variant">{detail}</p>
    </div>
  );
}
