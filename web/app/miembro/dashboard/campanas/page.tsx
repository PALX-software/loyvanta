"use client";

import Link from "next/link";
import { card, page, pageTitle, sectionTitle, textLink } from "../../../components/portal/styles";
import { longDay } from "../../../lib/campaigns";
import { CouponRow, RewardCard } from "../benefits";
import { LoadingState, useMemberResource, useWallet, type Reward } from "../memberData";

export default function MemberCampaignsPage() {
  const resource = useWallet();
  const wallet = resource.data;
  const rewards = useMemberResource<Reward[]>("/wallet/rewards");

  if (!wallet) return <div className={page}><LoadingState resource={resource} label="tu billetera" /></div>;

  // Las promociones de una misma campaña de la plaza se muestran juntas, antes que las demás.
  const campaigns = [...new Map((rewards.data ?? []).flatMap((r) => (r.campaign ? [[r.campaign.id, r.campaign] as const] : []))).values()]
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt));
  const list = (items: Reward[]) => (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {items.map((r) => <RewardCard key={r.id} reward={r} points={wallet.points} refreshList={rewards.reload} />)}
    </div>
  );
  const others = rewards.data?.filter((r) => !r.campaign);

  return (
    <div className={page}>
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>Campañas</h1>
        <p className="text-body-lg text-lv-on-surface-variant">
          Tienes {wallet.points.toLocaleString("es-MX")} pts para obtener recompensas de los locales de tu plaza.
        </p>
      </div>

      {campaigns.map((c) => (
        <section key={c.id} aria-labelledby={`campana-${c.id}`} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 rounded-lv-lg bg-lv-primary p-6 text-lv-on-primary">
            <h2 id={`campana-${c.id}`} className="font-display text-headline-md wrap-anywhere">{c.name}</h2>
            <p className="max-w-2xl text-body-lg wrap-anywhere">{c.description}</p>
            <p className="text-body-md">Hasta el {longDay(c.endsAt)}</p>
          </div>
          {list(rewards.data!.filter((r) => r.campaign?.id === c.id))}
        </section>
      ))}

      {!(others?.length === 0 && campaigns.length > 0) && <section aria-labelledby="disponibles" className="flex flex-col gap-4">
        <h2 id="disponibles" className={sectionTitle}>{campaigns.length > 0 ? "Más recompensas con puntos" : "Recompensas con puntos"}</h2>
        {!rewards.data && <LoadingState resource={rewards} label="las recompensas" />}
        {others?.length === 0 && <p className="text-body-md text-lv-on-surface-variant">No hay nuevas recompensas por ahora.</p>}
        {others && list(others)}
      </section>}

      <section aria-labelledby="mis-cupones" className={`flex flex-col gap-4 p-6 ${card}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mis-cupones" className={sectionTitle}>Cupones activos</h2>
          <Link href="/miembro/dashboard/billetera" className={textLink}>Ver movimientos</Link>
        </div>
        {wallet.activeCoupons.length === 0 && <p className="text-body-md text-lv-on-surface-variant">No tienes cupones activos por ahora.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          {wallet.activeCoupons.map((c) => <CouponRow key={c.id} coupon={c} />)}
        </div>
      </section>
    </div>
  );
}
