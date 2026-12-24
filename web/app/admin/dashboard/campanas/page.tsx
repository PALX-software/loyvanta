"use client";

import PageHeader from "../../../components/portal/PageHeader";
import PromotionStatus from "../../../components/portal/PromotionStatus";
import { card, page, tableHead } from "../../../components/portal/styles";
import { LoadingState, useApiResource } from "../../../lib/resource";

interface Promotion {
  id: string;
  title: string;
  description: string;
  store: string;
  pointsCost: number;
  active: boolean;
  expiresAt: string;
  redemptions: number;
}

export default function CampanasPage() {
  const resource = useApiResource<Promotion[]>("admin", "/admin/promotions");
  const promotions = resource.data;

  return (
    <div className={page}>
      <PageHeader title="Campañas" description="Promociones creadas por los locatarios de la plaza." />

      <div className={`overflow-hidden ${card}`}>
        {!promotions ? (
          <div className="p-6"><LoadingState resource={resource} label="las campañas" /></div>
        ) : promotions.length === 0 ? (
          <p className="p-6 text-body-md text-lv-on-surface-variant">Los locatarios aún no han creado promociones.</p>
        ) : (
          <table className="w-full text-left">
            <thead className={tableHead}>
              <tr>
                <th scope="col" className="px-4 py-3 sm:px-6">Campaña</th>
                <th scope="col" className="hidden px-4 py-3 lg:table-cell">Locatario</th>
                <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Puntos</th>
                <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Canjes</th>
                <th scope="col" className="hidden px-4 py-3 lg:table-cell">Vigencia</th>
                <th scope="col" className="px-4 py-3 sm:px-6">Estatus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lv-outline-variant text-body-md">
              {promotions.map((p) => {
                const cost = p.pointsCost.toLocaleString("es-MX");
                const redemptions = p.redemptions.toLocaleString("es-MX");
                const until = new Date(p.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-4 sm:px-6">
                      <p className="text-title-sm text-lv-on-surface wrap-anywhere">{p.title}</p>
                      <p className="text-lv-on-surface-variant wrap-anywhere">{p.description}</p>
                      <p className="mt-2 text-body-sm text-lv-on-surface-variant lg:hidden">
                        {p.store} · {cost} pts · Canjes: {redemptions} · Hasta el {until}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 lg:table-cell">{p.store}</td>
                    <td className="hidden whitespace-nowrap px-4 py-4 text-right font-mono text-mono-md text-lv-primary lg:table-cell">{cost} pts</td>
                    <td className="hidden px-4 py-4 text-right tabular-nums lg:table-cell">{redemptions}</td>
                    <td className="hidden whitespace-nowrap px-4 py-4 text-lv-on-surface-variant lg:table-cell">{until}</td>
                    <td className="px-4 py-4 sm:px-6"><PromotionStatus promotion={p} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
