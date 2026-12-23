"use client";

import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { couponTypeLabels, tierLabels } from "../../../lib/theme";
import CouponAction from "../CouponAction";
import { LoadingState, memberSinceLabel, useMemberResource, useWallet } from "../memberData";

interface HistoryItem {
  id: string;
  amount: number;
  amountSpent: number | null;
  type: "EARN" | "REDEEM";
  description: string;
  store: string | null;
  createdAt: string;
}

const GRADIENTS = [
  "linear-gradient(135deg,#78350f,#451a03)",
  "linear-gradient(135deg,#0f172a,#1e293b)",
  "linear-gradient(135deg,#7c3aed,#312e81)",
  "linear-gradient(135deg,#0369a1,#0c4a6e)",
];

const FILTERS = [
  { key: "ALL", label: "TODAS" },
  { key: "EARN", label: "GANADOS" },
  { key: "REDEEM", label: "CANJES" },
] as const;

export default function MemberCampaignsPage() {
  const resource = useWallet();
  const wallet = resource.data;
  const history = useMemberResource<HistoryItem[]>("/wallet/history");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("ALL");

  if (!wallet) return <div className="p-10"><LoadingState resource={resource} label="tu billetera" /></div>;

  const filteredHistory = filter === "ALL" ? history.data : history.data?.filter((h) => h.type === filter);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-10">
      <div className="grid gap-6 lg:grid-cols-[1fr_1.6fr]">
        <div className="space-y-5">
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm">
            <p className="text-xs font-bold tracking-wide text-mp-navy/40">ESCANEAR EN TIENDA</p>
            <div className="mx-auto mt-4 flex w-fit items-center justify-center rounded-xl border border-black/10 p-4">
              <QRCodeSVG value={wallet.memberCode} size={140} />
            </div>
            <p className="mt-4 text-sm text-mp-navy/50">
              Muestra este código en caja para acumular puntos Loyvanta en tu compra.
            </p>
          </div>

          <div className="rounded-2xl bg-mp-navy p-6 text-white">
            <div className="flex items-center justify-between">
              <span className="text-mp-gold">★</span>
              <span className="rounded-full bg-white/10 px-3 py-1 text-[10px] font-bold tracking-wide">
                ESTATUS {tierLabels[wallet.tier]?.replace("Nivel ", "").toUpperCase() ?? wallet.tier}
              </span>
            </div>
            <p className="mt-6 text-[11px] font-semibold text-white/40">TOTAL ACUMULADO</p>
            <p className="text-3xl font-bold">
              {wallet.points.toLocaleString("es-MX")} <span className="text-sm font-medium text-white/40">pts</span>
            </p>
            <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4">
              <div>
                {memberSinceLabel(wallet.memberSince) && (
                  <>
                    <p className="text-[10px] font-semibold text-white/70">SOCIO DESDE</p>
                    <p className="text-sm font-bold text-mp-gold">{memberSinceLabel(wallet.memberSince)}</p>
                  </>
                )}
              </div>
              <a href="/miembro/dashboard/billetera" className="text-xs font-semibold underline">Ver Detalles</a>
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-mp-navy">Cupones Activos</h2>
            <a href="/miembro/dashboard/billetera" className="text-xs font-bold text-mp-blue">EXPLORAR TODOS</a>
          </div>

          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            {wallet.activeCoupons.length === 0 && (
              <p className="text-sm text-mp-navy/40">No tienes cupones activos por ahora.</p>
            )}
            {wallet.activeCoupons.slice(0, 4).map((c, i) => (
              <div key={c.id} className="overflow-hidden rounded-2xl bg-white shadow-sm">
                <div className="relative flex h-28 items-center" style={{ background: GRADIENTS[i % GRADIENTS.length] }}>
                  <span className="absolute left-3 top-3 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-mp-navy">
                    {c.store ?? couponTypeLabels[c.type] ?? c.type}
                  </span>
                </div>
                <div className="p-4">
                  <p className="font-bold text-mp-navy">{c.title}</p>
                  <p className="mt-1 text-xs text-mp-navy/50">{c.description}</p>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-red-500">
                      Expira {new Date(c.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short" })}
                    </span>
                    <CouponAction
                      benefit={c}
                      refreshList={history.reload}
                      className="rounded-lg bg-mp-navy px-4 py-1.5 text-[11px] font-bold text-white hover:bg-mp-navy-light disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-mp-navy">Actividad Reciente</h2>
              <div className="flex gap-1 rounded-lg bg-mp-surface p-1">
                {FILTERS.map((f) => (
                  <button
                    key={f.key}
                    onClick={() => setFilter(f.key)}
                    aria-pressed={filter === f.key}
                    className={`rounded-md px-2 sm:px-3 py-1.5 text-[11px] font-bold tracking-wide ${
                      filter === f.key ? "bg-white text-mp-navy shadow-sm" : "text-mp-navy/40"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 divide-y divide-black/5">
              {!history.data && <LoadingState resource={history} label="tu actividad" />}
              {filteredHistory?.length === 0 && <p className="py-4 text-sm text-mp-navy/40">Sin movimientos.</p>}
              {filteredHistory?.map((h) => (
                <div key={h.id} className="flex items-center justify-between py-3.5">
                  <div className="flex items-center gap-3">
                    <span className={`flex h-9 w-9 items-center justify-center rounded-lg text-sm ${h.type === "EARN" ? "bg-mp-surface" : "bg-red-50"}`}>
                      {h.type === "EARN" ? "💎" : "🎁"}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-mp-navy">{h.store ?? h.description}</p>
                      {h.store && h.type === "REDEEM" && <p className="text-xs text-mp-navy/70">{h.description}</p>}
                      {h.amountSpent != null && (
                        <p className="text-xs text-mp-navy/70">
                          Compra de {h.amountSpent.toLocaleString("es-MX", { style: "currency", currency: "MXN" })} MXN
                        </p>
                      )}
                      <p className="text-xs text-mp-navy/70">
                        {new Date(h.createdAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}
                      </p>
                    </div>
                  </div>
                  <p className={`text-sm font-bold ${h.amount < 0 ? "text-red-500" : "text-green-600"}`}>
                    {h.amount > 0 ? "+" : ""}
                    {h.amount.toLocaleString("es-MX")} pts
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
