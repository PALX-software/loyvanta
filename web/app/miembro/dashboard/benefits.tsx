"use client";

import { LockIcon } from "../../components/portal/icons";
import { amberPill, card, insetCard, primaryButton } from "../../components/portal/styles";
import CouponCode from "./CouponCode";
import RewardClaim from "./RewardClaim";
import type { Reward, WalletCoupon } from "./memberData";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/** Recompensa que se obtiene con puntos, o cuánto falta para alcanzarla. */
export function RewardCard({ reward, points, refreshList }: { reward: Reward; points: number; refreshList: () => void }) {
  return (
    <article className={`flex flex-col justify-between gap-5 p-6 ${card}`}>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label-md text-lv-on-surface-variant">{reward.store ?? "Toda la plaza"}</span>
          <span className={`inline-flex shrink-0 items-center gap-1 font-mono text-mono-md ${reward.unlocked ? "text-lv-primary" : "text-lv-on-surface-variant"}`}>
            {!reward.unlocked && <LockIcon className="h-4 w-4" />}
            {reward.pointsCost.toLocaleString("es-MX")} pts
          </span>
        </div>
        <h3 className="font-display text-headline-sm text-lv-on-surface">{reward.title}</h3>
        {reward.value && <span className={`self-start ${amberPill}`}>{reward.value}</span>}
        <p className="text-body-md text-lv-on-surface-variant">{reward.description}</p>
        <p className="text-body-sm text-lv-on-surface-variant">Vence el {shortDate(reward.expiresAt)}</p>
      </div>
      {reward.unlocked ? (
        <RewardClaim reward={reward} refreshList={refreshList} className={`w-full ${primaryButton}`} />
      ) : (
        <div className="flex flex-col gap-1">
          <ProgressBar label={`Progreso para ${reward.title}`} value={points} max={reward.pointsCost} />
          <p className="text-body-sm text-lv-on-surface-variant">Te faltan {reward.pointsToUnlock.toLocaleString("es-MX")} pts</p>
        </div>
      )}
    </article>
  );
}

export function ProgressBar({ label, value, max, onPrimary = false }: { label: string; value: number; max: number; onPrimary?: boolean }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className={`h-2.5 w-full overflow-hidden rounded-lv-full ${onPrimary ? "bg-lv-primary-container" : "bg-lv-surface-container-highest"}`}
    >
      <div className={`h-full rounded-lv-full ${onPrimary ? "bg-lv-secondary-container" : "bg-lv-primary"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Cupón guardado en la billetera, listo para usarse en caja. */
export function CouponRow({ coupon, refreshList }: { coupon: WalletCoupon; refreshList?: () => void }) {
  return (
    <div data-testid="wallet-coupon" className={`flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center ${insetCard}`}>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className={amberPill}>{coupon.value}</span>
        <p className="text-title-md text-lv-on-surface">{coupon.title}</p>
        <p className="text-body-md text-lv-on-surface-variant">{coupon.description}</p>
        <p className="text-body-sm text-lv-on-surface-variant">
          {coupon.store ? `${coupon.store} · ` : ""}Vence el {shortDate(coupon.expiresAt)}
        </p>
      </div>
      <CouponCode coupon={coupon} refreshList={refreshList} className={`shrink-0 ${primaryButton}`} />
    </div>
  );
}
