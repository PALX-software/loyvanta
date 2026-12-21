"use client";

import { useEffect, useState } from "react";
import { apiFetch, MEMBER_TOKEN_KEY } from "../../lib/api";

interface WalletCoupon {
  id: string;
  title: string;
  description: string;
  type: string;
  value: string;
  store: string | null;
  expiresAt: string;
}

interface WalletData {
  memberCode: string;
  name: string;
  tier: string;
  points: number;
  nextTier: string | null;
  pointsToNext: number;
  isElite: boolean;
  activeCoupons: WalletCoupon[];
}

interface Store {
  id: string;
  name: string;
  category: string;
  location: string | null;
  pointsPerUnit: number;
}

interface Reward {
  id: string;
  title: string;
  description: string;
  pointsCost: number;
  pointsToUnlock: number;
  unlocked: boolean;
}

export default function MemberHomePage() {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);

  useEffect(() => {
    apiFetch<WalletData>("/wallet", MEMBER_TOKEN_KEY).then(setWallet);
    apiFetch<Store[]>("/stores", MEMBER_TOKEN_KEY).then((s) => setStores(s.slice(0, 3)));
    apiFetch<Reward[]>("/wallet/rewards", MEMBER_TOKEN_KEY).then((r) => setRewards(r.slice(0, 2)));
  }, []);

  if (!wallet) return <div className="p-10 text-mp-navy/60">Cargando...</div>;

  const [featured, ...rest] = wallet.activeCoupons;

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      {/* Hero */}
      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl bg-mp-navy p-8 text-white">
          <p className="text-xs font-bold tracking-wide text-mp-gold">EXCLUSIVO {wallet.tier}</p>
          <h1 className="mt-3 text-3xl font-bold">Hola, {wallet.name.split(" ")[0]}</h1>
          <p className="mt-3 max-w-sm text-sm text-white/60">
            Disfruta de beneficios seleccionados y acceso prioritario en todos nuestros centros Loyvanta.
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
            <p className="mt-1 text-sm text-mp-navy/70">Duplica tus puntos y desbloquea beneficios VIP al instante.</p>
          </div>
          <span className="rounded-full bg-mp-navy px-4 py-2 text-xs font-bold text-white">Conocer más</span>
        </a>
      )}

      {/* Campañas destacadas */}
      <div className="mt-10 flex items-center justify-between">
        <h2 className="text-xl font-bold text-mp-navy">Campañas Destacadas</h2>
        <a href="/miembro/dashboard/campanas" className="text-xs font-bold text-mp-blue">VER TODO →</a>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        {featured ? (
          <div className="relative flex min-h-[260px] flex-col justify-end overflow-hidden rounded-2xl bg-mp-navy p-8 text-white">
            <span className="absolute right-6 top-6 rounded-full bg-mp-gold px-3 py-1 text-[10px] font-bold text-mp-navy">
              {featured.type === "DISCOUNT" ? "SELECCIÓN GOLD" : featured.type}
            </span>
            <h3 className="max-w-sm text-2xl font-bold">{featured.title}</h3>
            <p className="mt-2 max-w-sm text-sm text-white/60">
              {featured.store ? `${featured.store} · ` : ""}
              {featured.description}
            </p>
            <button className="mt-5 w-fit rounded-lg bg-white px-5 py-2.5 text-xs font-bold tracking-wide text-mp-navy">
              RECLAMAR BENEFICIO
            </button>
          </div>
        ) : (
          <div className="flex min-h-[260px] items-center justify-center rounded-2xl bg-white text-sm text-mp-navy/40 shadow-sm">
            Sin campañas activas por ahora.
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
            </div>
          ))}
        </div>
      </div>

      {/* Locales cercanos + Próximas recompensas */}
      <div className="mt-10 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div>
          <h2 className="text-xl font-bold text-mp-navy">Locales Cercanos</h2>
          <div className="mt-4 space-y-3">
            {stores.map((s) => (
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
                <p className="text-right text-xs font-bold text-mp-gold-dark">
                  GANAS {s.pointsPerUnit}x
                  <span className="block font-normal text-mp-navy/40">pts por compra</span>
                </p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 className="text-xl font-bold text-mp-navy">Próximas Recompensas</h2>
          <div className="mt-4 space-y-3 rounded-2xl bg-white p-5 shadow-sm">
            {rewards.length === 0 && <p className="text-sm text-mp-navy/40">¡Ya desbloqueaste todo el catálogo!</p>}
            {rewards.map((r, i) => (
              <div key={r.id} className={i > 0 ? "border-t border-black/5 pt-3" : ""}>
                <p className="text-sm font-bold text-mp-navy">{r.title}</p>
                <p className="mt-1 text-xs text-mp-navy/50">
                  {r.unlocked ? "¡Desbloqueado!" : `Faltan ${r.pointsToUnlock.toLocaleString("es-MX")} pts para desbloquear`}
                </p>
                <div className="mt-2 h-1.5 rounded-full bg-mp-surface">
                  <div
                    className="h-1.5 rounded-full bg-mp-gold"
                    style={{ width: `${Math.min((wallet.points / r.pointsCost) * 100, 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-2xl bg-mp-navy p-5 text-white">
            <p className="text-[10px] font-bold tracking-wide text-mp-gold">{wallet.tier} PERK</p>
            <p className="mt-2 text-sm">Escanea tu código en cualquier tótem para acumular puntos hoy.</p>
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
