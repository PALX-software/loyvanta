"use client";

import { QRCodeSVG } from "qrcode.react";
import { tierLabels } from "../../../lib/theme";
import CouponAction from "../CouponAction";
import { LoadingState, memberSinceLabel, useWallet } from "../memberData";

export default function MemberWalletPage() {
  const resource = useWallet();
  const wallet = resource.data;

  if (!wallet) return <div className="p-10"><LoadingState resource={resource} label="tu billetera" /></div>;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8 sm:py-10">
      <h1 className="text-2xl font-bold text-mp-navy">Billetera digital</h1>
      <p className="mt-1 text-sm text-mp-navy/60">Tu membresía y beneficios, siempre contigo.</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col items-center rounded-2xl bg-mp-navy p-8 text-white">
          <div className="flex w-full items-center justify-between">
            <div>
              <p className="text-[10px] font-semibold tracking-wide text-white/40">MEMBRESÍA DIGITAL</p>
              <p className="text-sm font-bold">{wallet.memberCode}</p>
            </div>
            <span className="rounded-full bg-mp-gold px-3 py-1 text-[10px] font-bold text-mp-navy">
              {tierLabels[wallet.tier] ?? wallet.tier}
            </span>
          </div>

          <div className="mt-6 rounded-xl bg-white p-4">
            <QRCodeSVG value={wallet.memberCode} size={160} />
          </div>

          <p className="mt-5 text-base font-bold">{wallet.name}</p>
          <p className="text-xs font-semibold text-mp-gold">Escanea para puntos</p>
          <p className="mt-1 text-center text-[11px] text-white/40">Muestra este código en caja al pagar</p>
          {memberSinceLabel(wallet.memberSince) && (
            <p className="mt-4 text-[11px] text-white/70">Socio desde {memberSinceLabel(wallet.memberSince)}</p>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-mp-navy/40">Saldo</p>
          <p className="text-4xl font-bold text-mp-navy">{wallet.points.toLocaleString("es-MX")} <span className="text-base font-medium text-mp-navy/40">pts</span></p>

          <button type="button" onClick={resource.reload} className="mt-2 text-sm font-semibold text-mp-blue underline">
            Actualizar saldo y cupones
          </button>

          <h2 className="mt-8 text-sm font-bold uppercase tracking-wide text-mp-navy/60">Cupones activos</h2>
          <div className="mt-3 space-y-3">
            {wallet.activeCoupons.length === 0 && <p className="text-sm text-mp-navy/40">No tienes cupones activos.</p>}
            {wallet.activeCoupons.map((c) => (
              <div key={c.id} data-testid="wallet-coupon" className="rounded-xl bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-mp-navy">{c.title}</p>
                  <span className="rounded-full bg-mp-surface px-2.5 py-1 text-[10px] font-bold text-mp-navy/60">{c.value}</span>
                </div>
                <p className="mt-1 text-xs text-mp-navy/50">
                  {c.store ? `${c.store} · ` : ""}
                  {c.description}
                </p>
                <p className="mt-2 text-xs text-mp-navy/70">Vence el {new Date(c.expiresAt).toLocaleString("es-MX")}</p>
                <CouponAction
                  benefit={c}
                  className="mt-3 w-full rounded-lg bg-mp-navy py-2 text-xs font-bold tracking-wide text-white hover:bg-mp-navy-light disabled:opacity-60"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
