"use client";

import { multiplierBadge } from "../../lib/multiplier";
import { tierName } from "../../lib/theme";
import CouponAction from "./CouponAction";
import { LoadingState, useMemberResource, useWallet, type Reward } from "./memberData";

interface Store {
  id: string;
  name: string;
  category: string;
  location: string | null;
  pointsPerUnit: number;
}

export default function MemberHomePage() {
  const resource = useWallet();
  const wallet = resource.data;
  const stores = useMemberResource<Store[]>("/stores");
  const rewards = useMemberResource<Reward[]>("/wallet/rewards");

  if (!wallet) return <div className="p-10"><LoadingState resource={resource} label="tu billetera" /></div>;

  const [featured, ...rest] = wallet.activeCoupons;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-10">
      {/* Hero */}
      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl bg-mp-navy p-8 text-white">
          <p className="text-xs font-bold tracking-wide text-mp-gold">NIVEL {tierName(wallet.tier).toUpperCase()}</p>
          <h1 className="mt-3 text-3xl font-bold">Hola, {wallet.name.split(" ")[0]}</h1>
          <p className="mt-3 max-w-sm text-sm text-white/60">
            Acumula puntos en los locales participantes y canjéalos por recompensas y cupones.
          </p>
        </div>

        <div className="rounded-2xl bg-mp-navy-dark p-6 text-white">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-white/50">SALDO ACUMULADO</p>
            <span>💎</span>
          </div>
          <p className="mt-2 text-3xl font-bold">
            {wallet.points.toLocaleString("es-MX")} <span className="text-sm font-medium text-white/50">pts</span>
          </p>
          {wallet.nextTier && (
            <>
              <p className="mt-6 text-[11px] font-semibold text-white/40">PRÓXIMO NIVEL</p>
              <p className="text-sm font-bold text-mp-gold">
                {wallet.nextTier} ({wallet.pointsToNext.toLocaleString("es-MX")} pts)
              </p>
            </>
          )}
        </div>
      </div>

      {!wallet.isElite && (
        <a
          href="/miembro/dashboard/elite"
          className="mt-5 flex items-center justify-between rounded-2xl bg-gradient-to-r from-mp-gold/20 to-mp-gold/5 p-5 shadow-sm"
        >
          <div>
            <p className="text-xs font-bold tracking-wide text-mp-gold-dark">★ LOYVANTA ELITE</p>
            <p className="mt-1 text-sm text-mp-navy/70">Gana el doble de puntos en tus compras por $230.84 MXN al mes, IVA incluido ($199 + IVA).</p>
          </div>
          <span className="rounded-full bg-mp-navy px-4 py-2 text-xs font-bold text-white">Conocer más</span>
        </a>
      )}

      {/* Campañas destacadas */}
      <div className="mt-10 flex items-center justify-between">
        <h2 className="text-xl font-bold text-mp-navy">Tus cupones</h2>
        <a href="/miembro/dashboard/billetera" className="text-xs font-bold text-mp-blue">VER TODOS →</a>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        {featured ? (
          <div className="relative flex min-h-[260px] flex-col justify-end overflow-hidden rounded-2xl bg-mp-navy p-8 text-white">
            <span className="absolute right-6 top-6 rounded-full bg-mp-gold px-3 py-1 text-[10px] font-bold text-mp-navy">
              {featured.value}
            </span>
            <h3 className="max-w-sm text-2xl font-bold">{featured.title}</h3>
            <p className="mt-2 max-w-sm text-sm text-white/60">
              {featured.store ? `${featured.store} · ` : ""}
              {featured.description}
            </p>
            <CouponAction
              benefit={featured}
              className="mt-5 w-fit rounded-lg bg-white px-5 py-2.5 text-xs font-bold tracking-wide text-mp-navy"
            />
          </div>
        ) : (
          <div className="flex min-h-32 items-center justify-center rounded-2xl bg-white p-6 text-center text-sm text-mp-navy/70 shadow-sm">
            <a href="#recompensas" className="font-semibold underline">Explora las recompensas para obtener tu primer cupón</a>
          </div>
        )}

        <div className="space-y-4">
          {rest.slice(0, 2).map((c) => (
            <div key={c.id} className="rounded-2xl bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-lg">🎁</span>
                <span className="text-xs font-bold text-mp-gold-dark">{c.value}</span>
              </div>
              <p className="mt-3 font-bold text-mp-navy">{c.title}</p>
              <p className="mt-1 text-xs text-mp-navy/50">
                {c.store ? `${c.store} · ` : ""}
                {c.description}
              </p>
              <CouponAction
                benefit={c}
                className="mt-3 rounded-lg bg-mp-navy px-4 py-2 text-xs font-bold text-white"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Locales cercanos + Próximas recompensas */}
      <div className="mt-10 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div>
          <h2 className="text-xl font-bold text-mp-navy">Locales cercanos</h2>
          <div className="mt-4 space-y-3">
            {!stores.data && <LoadingState resource={stores} label="los locales" />}
            {stores.data?.slice(0, 3).map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-mp-surface text-sm font-bold text-mp-navy">
                    {s.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <p className="font-semibold text-mp-navy">{s.name}</p>
                    <p className="text-xs text-mp-navy/50">
                      {s.category}
                      {s.location ? ` · ${s.location}` : ""}
                    </p>
                  </div>
                </div>
                {multiplierBadge(s.pointsPerUnit) && (
                  <p className="text-right text-xs font-bold text-mp-gold-dark">
                    {multiplierBadge(s.pointsPerUnit)}
                    <span className="block font-normal text-mp-navy/40">pts por compra</span>
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 id="recompensas" className="text-xl font-bold text-mp-navy">Recompensas con puntos</h2>
          <div className="mt-4 space-y-3 rounded-2xl bg-white p-5 shadow-sm">
            {!rewards.data && <LoadingState resource={rewards} label="las recompensas" />}
            {rewards.data?.length === 0 && <p className="text-sm text-mp-navy/70">No hay nuevas recompensas por ahora.</p>}
            {rewards.data?.map((r, i) => (
              <div key={r.id} className={i > 0 ? "border-t border-black/5 pt-3" : ""}>
                <p className="text-sm font-bold text-mp-navy">{r.title}</p>
                {r.store && <p className="mt-1 text-xs font-semibold text-mp-navy/70">{r.store}</p>}
                <p className="mt-1 text-xs text-mp-navy/70">{r.description}</p>
                <p className="mt-1 text-xs text-mp-navy/70">
                  Vence el {new Date(r.expiresAt).toLocaleDateString("es-MX")}
                </p>
                {r.unlocked ? (
                  <CouponAction
                    benefit={r}
                    refreshList={rewards.reload}
                    className="mt-3 w-full rounded-lg bg-mp-navy py-2.5 text-xs font-bold text-white hover:bg-mp-navy-light"
                  />
                ) : (
                  <>
                    <p className="mt-2 text-xs font-semibold text-mp-navy">
                      {r.pointsCost.toLocaleString("es-MX")} pts · Te faltan {r.pointsToUnlock.toLocaleString("es-MX")} pts
                    </p>
                    <progress
                      aria-label={`Progreso para ${r.title}`}
                      value={wallet.points}
                      max={r.pointsCost}
                      className="mt-2 block h-1.5 w-full accent-mp-gold"
                    />
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-2xl bg-mp-navy p-5 text-white">
            <p className="text-[10px] font-bold tracking-wide text-mp-gold">SOCIO {tierName(wallet.tier).toUpperCase()}</p>
            <p className="mt-2 text-sm">Muestra tu código en caja para acumular puntos por tu compra.</p>
            <a
              href="/miembro/dashboard/billetera"
              className="mt-4 block rounded-lg bg-white py-2.5 text-center text-xs font-bold tracking-wide text-mp-navy"
            >
              VER MI CÓDIGO QR
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
