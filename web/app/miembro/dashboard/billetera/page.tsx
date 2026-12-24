"use client";

import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { RefreshIcon } from "../../../components/portal/icons";
import { amberPill, card, focusRing, page, pageTitle, sectionTitle, textLink } from "../../../components/portal/styles";
import { tierLabels } from "../../../lib/theme";
import { activityDetail, activityTitle, movementDate, PointsAmount, spentLabel, type HistoryItem } from "../activity";
import { CouponRow } from "../benefits";
import { LoadingState, memberSinceLabel, useMemberResource, useWallet } from "../memberData";

const FILTERS = [
  { key: "ALL", label: "Todas" },
  { key: "EARN", label: "Ganados" },
  { key: "REDEEM", label: "Canjes" },
] as const;

export default function MemberWalletPage() {
  const resource = useWallet();
  const wallet = resource.data;
  const history = useMemberResource<HistoryItem[]>("/wallet/history");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("ALL");

  if (!wallet) return <div className={page}><LoadingState resource={resource} label="tu billetera" /></div>;

  const since = memberSinceLabel(wallet.memberSince);
  const movements = filter === "ALL" ? history.data : history.data?.filter((h) => h.type === filter);

  return (
    <div className={page}>
      <h1 className={pageTitle}>Billetera y movimientos</h1>

      <div className="grid gap-6 lg:grid-cols-12">
        <section aria-label="Tu código de socio" className="flex flex-col items-center gap-5 self-start rounded-lv-lg bg-lv-primary p-6 text-center text-lv-on-primary lg:col-span-5">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className={amberPill}>{tierLabels[wallet.tier] ?? wallet.tier}</span>
            {since && <span className="text-body-md text-lv-on-primary-container">Socio desde {since}</span>}
          </div>
          <div className="rounded-lv-lg bg-white p-4">
            <QRCodeSVG value={wallet.memberCode} size={168} title={`Código QR de socio ${wallet.memberCode}`} />
          </div>
          <div className="flex flex-col gap-1">
            <p className="font-mono text-title-lg">{wallet.memberCode}</p>
            <p className="text-body-md text-lv-on-primary-container">Muestra este código en caja al pagar</p>
          </div>
        </section>

        <div className="flex flex-col gap-6 lg:col-span-7">
          <section aria-label="Saldo" className={`flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center ${card}`}>
            <div className="flex flex-col gap-1">
              <p className="text-title-sm text-lv-on-surface-variant">Saldo</p>
              <p className="font-display text-display-lg-mobile tabular-nums text-lv-on-surface sm:text-display-lg">
                {wallet.points.toLocaleString("es-MX")} pts
              </p>
            </div>
            <button
              type="button"
              onClick={() => { resource.reload(); history.reload(); }}
              className={`gap-2 self-start sm:self-center ${textLink}`}
            >
              <RefreshIcon className="h-4 w-4" />
              Actualizar saldo y cupones
            </button>
          </section>

          <section aria-labelledby="cupones-activos" className={`flex flex-1 flex-col gap-4 p-6 ${card}`}>
            <h2 id="cupones-activos" className={sectionTitle}>Cupones activos</h2>
            {wallet.activeCoupons.length === 0 && <p className="text-body-md text-lv-on-surface-variant">No tienes cupones activos.</p>}
            {wallet.activeCoupons.map((c) => <CouponRow key={c.id} coupon={c} />)}
          </section>
        </div>
      </div>

      <section aria-labelledby="actividad-reciente" className={`flex flex-col gap-4 p-6 ${card}`}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <h2 id="actividad-reciente" className={sectionTitle}>Actividad reciente</h2>
          <div role="group" aria-label="Filtrar actividad" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`min-h-11 rounded-lv-full border px-4 text-label-lg transition-colors duration-150 ease-state-change ${focusRing} ${
                  filter === f.key
                    ? "border-lv-primary bg-lv-primary text-lv-on-primary"
                    : "border-lv-outline-variant bg-lv-surface-container-low text-lv-on-surface-variant hover:bg-lv-surface-container"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {!history.data && <LoadingState resource={history} label="tu actividad" />}
        {movements?.length === 0 && <p className="text-body-md text-lv-on-surface-variant">Sin movimientos.</p>}
        {movements && movements.length > 0 && (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-lv-outline-variant text-label-md text-lv-on-surface-variant">
                <th scope="col" className="hidden py-3 pr-4 sm:table-cell">Fecha</th>
                <th scope="col" className="py-3 pr-4">Movimiento</th>
                <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">Monto de compra</th>
                <th scope="col" className="py-3 text-right">Puntos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lv-outline-variant">
              {movements.map((h) => {
                const date = movementDate(h);
                const spent = spentLabel(h);
                const detail = activityDetail(h);
                return (
                  <tr key={h.id}>
                    <td className="hidden whitespace-nowrap py-4 pr-4 text-body-md text-lv-on-surface-variant sm:table-cell">{date}</td>
                    <td className="py-4 pr-4">
                      <p className="text-title-sm text-lv-on-surface">{activityTitle(h)}</p>
                      {detail && <p className="text-body-sm text-lv-on-surface-variant">{detail}</p>}
                      {/* En celular la fecha y el monto van debajo, para que los puntos no salgan de la pantalla. */}
                      <p className="text-body-sm text-lv-on-surface-variant sm:hidden">{spent ? `${date} · ${spent}` : date}</p>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-4 text-right text-body-md tabular-nums text-lv-on-surface sm:table-cell">
                      {spent ?? <><span aria-hidden>—</span><span className="sr-only">Sin compra</span></>}
                    </td>
                    <td className="py-4 text-right"><PointsAmount amount={h.amount} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
