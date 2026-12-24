"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import PlazaName from "../../components/PlazaName";
import { MedalIcon } from "../../components/portal/icons";
import { amberPill, card, page, pageTitle, sectionTitle, textLink } from "../../components/portal/styles";
import { MEMBER_TOKEN_KEY } from "../../lib/api";
import { tierLabels, tierName } from "../../lib/theme";
import { activityDetail, activityTitle, movementDate, PointsAmount, spentLabel, type HistoryItem } from "./activity";
import { CouponRow, ProgressBar, RewardCard } from "./benefits";
import { LoadingState, useMemberResource, useWallet, type Reward } from "./memberData";

// 10 puntos equivalen aproximadamente a 1 peso (server/knowledge/niveles-y-puntos.md).
const POINTS_PER_MXN = 10;

export default function MemberHomePage() {
  const resource = useWallet();
  const wallet = resource.data;
  const rewards = useMemberResource<Reward[]>("/wallet/rewards");
  const history = useMemberResource<HistoryItem[]>("/wallet/history");

  if (!wallet) return <div className={page}><LoadingState resource={resource} label="tu billetera" /></div>;

  const nextTierAt = wallet.points + wallet.pointsToNext;

  return (
    <div className={page}>
      <div className="flex flex-col gap-1">
        <h1 className={pageTitle}>Hola, {wallet.name.split(" ")[0]}</h1>
        <PlazaName tokenKey={MEMBER_TOKEN_KEY} className="text-body-lg text-lv-on-surface-variant" />
      </div>

      <section aria-label="Tu membresía y tu código" className="grid gap-6 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-6 rounded-lv-lg bg-lv-primary p-6 text-lv-on-primary lg:col-span-7">
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col items-start gap-2">
              <span className={amberPill}>{tierLabels[wallet.tier] ?? wallet.tier}</span>
              <p className="mt-1 font-display text-display-lg-mobile tabular-nums sm:text-display-lg">
                {wallet.points.toLocaleString("es-MX")} pts
              </p>
              <p className="text-body-md text-lv-on-primary-container">
                Equivale aproximadamente a ${Math.floor(wallet.points / POINTS_PER_MXN).toLocaleString("es-MX")}{"\u00a0"}MXN
              </p>
            </div>
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-md bg-lv-primary-container text-lv-on-primary-container">
              <MedalIcon className="h-6 w-6" />
            </span>
          </div>

          <div className="flex flex-col gap-2 border-t border-lv-primary-container pt-4">
            {wallet.nextTier ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span className="text-label-lg">
                    Nivel {tierName(wallet.nextTier)} desde {nextTierAt.toLocaleString("es-MX")} pts
                  </span>
                  <span className="text-body-md tabular-nums text-lv-on-primary-container">
                    Te faltan {wallet.pointsToNext.toLocaleString("es-MX")} pts
                  </span>
                </div>
                <ProgressBar label={`Progreso al nivel ${tierName(wallet.nextTier)}`} value={wallet.points} max={nextTierAt} onPrimary />
              </>
            ) : (
              <p className="text-label-lg">Ya estás en el nivel más alto.</p>
            )}
          </div>
        </div>

        <div className={`flex flex-col items-center justify-center gap-3 p-6 text-center lg:col-span-5 ${card}`}>
          <div className="rounded-lv-lg border border-lv-outline-variant bg-white p-4">
            <QRCodeSVG value={wallet.memberCode} size={144} title={`Código QR de socio ${wallet.memberCode}`} />
          </div>
          <p className="font-mono text-title-md text-lv-primary">{wallet.memberCode}</p>
          <p className="max-w-xs text-body-md text-lv-on-surface-variant">Muestra este código en caja para acumular puntos por tu compra</p>
        </div>
      </section>

      <section aria-labelledby="recompensas" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="recompensas" className={sectionTitle}>Recompensas con puntos</h2>
          <Link href="/miembro/dashboard/campanas" className={textLink}>Ver todas</Link>
        </div>
        {!rewards.data && <LoadingState resource={rewards} label="las recompensas" />}
        {rewards.data?.length === 0 && <p className="text-body-md text-lv-on-surface-variant">No hay nuevas recompensas por ahora.</p>}
        <div className="grid gap-6 md:grid-cols-3">
          {rewards.data?.slice(0, 3).map((r) => (
            <RewardCard key={r.id} reward={r} points={wallet.points} refreshList={() => { rewards.reload(); history.reload(); }} />
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="cupones" className={`flex flex-col gap-4 p-6 ${card}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cupones" className={sectionTitle}>Tus cupones</h2>
            <Link href="/miembro/dashboard/billetera" className={textLink}>Ver billetera</Link>
          </div>
          {wallet.activeCoupons.length === 0 && (
            <p className="text-body-md text-lv-on-surface-variant">Todavía no tienes cupones. Obtén el primero con tus puntos.</p>
          )}
          {wallet.activeCoupons.slice(0, 2).map((c) => <CouponRow key={c.id} coupon={c} />)}
        </section>

        <section aria-labelledby="actividad" className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 id="actividad" className={sectionTitle}>Actividad reciente</h2>
          {!history.data && <LoadingState resource={history} label="tu actividad" />}
          {history.data?.length === 0 && <p className="text-body-md text-lv-on-surface-variant">Todavía no tienes movimientos.</p>}
          <ul className="divide-y divide-lv-outline-variant">
            {history.data?.slice(0, 4).map((h) => {
              const spent = spentLabel(h);
              const detail = [spent ? `Compra de ${spent}` : activityDetail(h), movementDate(h)].filter(Boolean).join(" · ");
              return (
                <li key={h.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-title-sm text-lv-on-surface">{activityTitle(h)}</span>
                    <span className="text-body-sm text-lv-on-surface-variant">{detail}</span>
                  </div>
                  <PointsAmount amount={h.amount} />
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
