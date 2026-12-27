"use client";

import Link from "next/link";
import { useState } from "react";
import { Stat, StatusPill } from "../../../components/portal/campaigns";
import PageHeader from "../../../components/portal/PageHeader";
import { card, filterButton, outlineButton, page, primaryButton, tableHead } from "../../../components/portal/styles";
import { dateRange, number, plural, type PlazaCampaign, type Promotion } from "../../../lib/campaigns";
import { LoadingState, useApiResource } from "../../../lib/resource";

export default function AdminCampaignsPage() {
  const [view, setView] = useState<"plaza" | "stores">("plaza");
  return (
    <div className={page}>
      <PageHeader
        title="Campañas"
        description="Invita a los locatarios a una campaña de la plaza: cada uno se suma con una promoción suya."
        action={<Link href="/admin/dashboard/campanas/nueva" className={primaryButton}>Nueva campaña</Link>}
      />
      <div role="group" aria-label="Qué campañas ver" className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={view === "plaza"} onClick={() => setView("plaza")} className={filterButton(view === "plaza")}>De la plaza</button>
        <button type="button" aria-pressed={view === "stores"} onClick={() => setView("stores")} className={filterButton(view === "stores")}>Promociones de los locatarios</button>
      </div>
      {view === "plaza" ? <PlazaCampaigns /> : <StorePromotions />}
    </div>
  );
}

function PlazaCampaigns() {
  const resource = useApiResource<PlazaCampaign[]>("admin", "/admin/campaigns");
  const campaigns = resource.data;
  if (!campaigns) return <div className={`p-6 ${card}`}><LoadingState resource={resource} label="las campañas" /></div>;
  if (campaigns.length === 0) {
    return (
      <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>
        Aún no hay campañas de la plaza. Crea una con su nombre y sus fechas, y elige a qué locales invitas.
      </p>
    );
  }
  const total = (key: "obtained" | "used") => campaigns.reduce((sum, c) => sum + c[key], 0);
  const waiting = campaigns.filter((c) => (c.status === "SCHEDULED" || c.status === "ACTIVE") && c.pending > 0);
  const pending = waiting.reduce((sum, c) => sum + c.pending, 0);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Cupones obtenidos" value={number(total("obtained"))} detail="En campañas de la plaza" />
        <Stat label="Usados en caja" value={number(total("used"))} detail={`De ${plural(total("obtained"), "obtenido", "obtenidos")}`} share={total("used")} of={total("obtained")} />
        <Stat
          label="Invitaciones por responder"
          value={number(pending)}
          detail={waiting.length === 0 ? "Nadie falta por responder" : waiting.length === 1 ? `A «${waiting[0].name}»` : `En ${number(waiting.length)} campañas`}
        />
      </div>
      <div className={`overflow-hidden ${card}`}>
        <table className="w-full text-left">
          <thead className={tableHead}>
            <tr>
              <th scope="col" className="px-4 py-3 sm:px-6">Campaña</th>
              <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Locales</th>
              <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Obtenidos</th>
              <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Usados</th>
              <th scope="col" className="hidden px-4 py-3 lg:table-cell">Estatus</th>
              <th scope="col" className="px-4 py-3 sm:px-6"><span className="sr-only">Acción</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-lv-outline-variant">
            {campaigns.map((c) => {
              const draft = c.status === "DRAFT";
              const stores = draft ? "Sin invitar" : `${number(c.joined)} de ${number(c.invited)}`;
              return (
                <tr key={c.id}>
                  <td className="px-4 py-4 sm:px-6">
                    <p className="text-title-sm text-lv-on-surface wrap-anywhere">{c.name}</p>
                    <p className="text-body-md text-lv-on-surface-variant">{dateRange(c.startsAt, c.endsAt)}</p>
                    <div className="mt-2 flex flex-col items-start gap-2 text-body-sm text-lv-on-surface-variant lg:hidden">
                      <span>{draft ? stores : `Participan ${stores} locales · Obtenidos: ${number(c.obtained)} · Usados: ${number(c.used)}`}</span>
                      <StatusPill status={c.status} />
                    </div>
                  </td>
                  <td className="hidden whitespace-nowrap px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{stores}</td>
                  <td className="hidden px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{number(c.obtained)}</td>
                  <td className="hidden px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{number(c.used)}</td>
                  <td className="hidden px-4 py-4 lg:table-cell"><StatusPill status={c.status} /></td>
                  <td className="px-4 py-4 text-right sm:px-6">
                    <Link href={`/admin/dashboard/campanas/${draft ? "nueva" : "detalle"}?id=${c.id}`} aria-label={`${draft ? "Continuar" : "Ver"} ${c.name}`} className={outlineButton}>
                      {draft ? "Continuar" : "Ver"}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function StorePromotions() {
  const resource = useApiResource<(Promotion & { store: string })[]>("admin", "/admin/promotions");
  const promotions = resource.data;
  if (!promotions) return <div className={`p-6 ${card}`}><LoadingState resource={resource} label="las promociones" /></div>;
  if (promotions.length === 0) return <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>Los locatarios aún no han publicado promociones.</p>;
  return (
    <div className={`overflow-hidden ${card}`}>
      <table className="w-full text-left">
        <thead className={tableHead}>
          <tr>
            <th scope="col" className="px-4 py-3 sm:px-6">Promoción</th>
            <th scope="col" className="hidden px-4 py-3 lg:table-cell">Local</th>
            <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Puntos</th>
            <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Obtenidos</th>
            <th scope="col" className="hidden px-4 py-3 text-right lg:table-cell">Usados</th>
            <th scope="col" className="px-4 py-3 sm:px-6">Estatus</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-lv-outline-variant text-body-md">
          {promotions.map((p) => {
            const obtained = p.maxClaims === null ? number(p.claimed) : `${number(p.claimed)} de ${number(p.maxClaims)}`;
            return (
              <tr key={p.id}>
                <td className="px-4 py-4 sm:px-6">
                  <p className="text-title-sm text-lv-on-surface wrap-anywhere">{p.title}</p>
                  <p className="text-lv-on-surface-variant">{dateRange(p.startsAt, p.expiresAt)}</p>
                  <p className="mt-2 text-body-sm text-lv-on-surface-variant wrap-anywhere lg:hidden">
                    {p.store} · {number(p.pointsCost)} pts · Obtenidos: {obtained} · Usados: {number(p.used ?? 0)}
                  </p>
                </td>
                <td className="hidden px-4 py-4 wrap-anywhere lg:table-cell">{p.store}</td>
                <td className="hidden px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{number(p.pointsCost)}</td>
                <td className="hidden whitespace-nowrap px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{obtained}</td>
                <td className="hidden px-4 py-4 text-right font-mono text-mono-md lg:table-cell">{number(p.used ?? 0)}</td>
                <td className="px-4 py-4 sm:px-6"><StatusPill status={p.status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-lv-outline-variant px-4 py-3 text-body-md text-lv-on-surface-variant sm:px-6">{plural(promotions.length, "promoción", "promociones")}</p>
    </div>
  );
}
