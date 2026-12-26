"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Notice, Stat, StatusPill } from "../../../components/portal/campaigns";
import PageHeader from "../../../components/portal/PageHeader";
import { card, filterButton, greenPill, outlineButton, outlinePill, page, primaryButton, sectionTitle, tableHead, textLink } from "../../../components/portal/styles";
import { apiFetch, errorText, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { dateRange, longDay, number, plural, type Invitation, type Promotion, type PromotionStatus } from "../../../lib/campaigns";
import { LoadingState, useApiResource } from "../../../lib/resource";

const FILTERS: { label: string; statuses: PromotionStatus[] }[] = [
  { label: "Activas", statuses: ["ACTIVE", "SOLD_OUT"] },
  { label: "Programadas", statuses: ["SCHEDULED"] },
  { label: "Pausadas", statuses: ["PAUSED"] },
  { label: "Borradores", statuses: ["DRAFT"] },
  { label: "Terminadas", statuses: ["ENDED"] },
];

export default function RetailerCampaignsPage() {
  const resource = useApiResource<Promotion[]>("retailer", "/retailer/promotions");
  const invitations = useApiResource<Invitation[]>("retailer", "/retailer/campaigns");
  const [filter, setFilter] = useState<string | null>(null);
  const promotions = resource.data;

  const total = (key: "claimed" | "used") => (promotions ?? []).reduce((sum, p) => sum + (p[key] ?? 0), 0);
  const points = (promotions ?? []).reduce((sum, p) => sum + p.claimed * p.pointsCost, 0);
  const inFilter = (label: string | null) => {
    const statuses = FILTERS.find((f) => f.label === label)?.statuses;
    return (promotions ?? []).filter((p) => !statuses || statuses.includes(p.status));
  };
  const shown = inFilter(filter);

  return (
    <div className={page}>
      <PageHeader
        title="Campañas"
        description="Crea tus promociones y súmalas a las campañas de tu plaza."
        action={<Link href="/comercio/dashboard/campanas/nueva" className={primaryButton}>Nueva promoción</Link>}
      />

      <PlazaInvitations resource={invitations} />

      <section aria-labelledby="mis-promociones" className="flex flex-col gap-6">
        <h2 id="mis-promociones" className={sectionTitle}>Tus promociones</h2>
        {!promotions ? (
          <div className={`p-6 ${card}`}><LoadingState resource={resource} label="tus promociones" /></div>
        ) : promotions.length === 0 ? (
          <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>
            Aún no has creado promociones. Ofrece algo de tu local a cambio de puntos: el socio lo obtiene y lo usa en tu caja.
          </p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Stat label="Cupones obtenidos" value={number(total("claimed"))} detail="Desde tu primera promoción" />
              <Stat label="Usados en tu caja" value={number(total("used"))} detail={`De ${plural(total("claimed"), "obtenido", "obtenidos")}`} share={total("used")} of={total("claimed")} />
              <Stat label="Puntos canjeados" value={number(points)} detail="En tus promociones" />
            </div>

            <div role="group" aria-label="Filtrar por estatus" className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)} className={filterButton(filter === null)}>Todas {number(promotions.length)}</button>
              {FILTERS.map(({ label }) => ({ label, count: inFilter(label).length })).filter((f) => f.count > 0 || f.label === filter).map((f) => (
                <button key={f.label} type="button" aria-pressed={filter === f.label} onClick={() => setFilter(f.label)} className={filterButton(filter === f.label)}>
                  {f.label} {number(f.count)}
                </button>
              ))}
            </div>

            <div className={`overflow-hidden ${card}`}>
              <table className="w-full text-left">
                <thead className={tableHead}>
                  <tr>
                    <th scope="col" className="px-4 py-3 sm:px-6">Promoción</th>
                    <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Puntos</th>
                    <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Obtenidos</th>
                    <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Usados</th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">Estatus</th>
                    <th scope="col" className="px-4 py-3 sm:px-6"><span className="sr-only">Acción</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-lv-outline-variant">
                  {shown.map((p) => {
                    const obtained = p.maxClaims === null ? number(p.claimed) : `${number(p.claimed)} de ${number(p.maxClaims)}`;
                    const draft = p.status === "DRAFT";
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-4 sm:px-6">
                          <p className="text-title-sm text-lv-on-surface wrap-anywhere">{p.title}</p>
                          <p className="text-body-md text-lv-on-surface-variant">{dateRange(p.startsAt, p.expiresAt)}</p>
                          <div className="mt-2 flex flex-col items-start gap-2 text-body-sm text-lv-on-surface-variant md:hidden">
                            <span>{number(p.pointsCost)} pts · Obtenidos: {obtained} · Usados: {number(p.used ?? 0)}</span>
                            <StatusPill status={p.status} />
                          </div>
                        </td>
                        <td className="hidden px-4 py-4 text-right font-mono text-mono-md md:table-cell">{number(p.pointsCost)}</td>
                        <td className="hidden whitespace-nowrap px-4 py-4 text-right font-mono text-mono-md md:table-cell">{obtained}</td>
                        <td className="hidden px-4 py-4 text-right font-mono text-mono-md md:table-cell">{number(p.used ?? 0)}</td>
                        <td className="hidden px-4 py-4 md:table-cell"><StatusPill status={p.status} /></td>
                        <td className="px-4 py-4 text-right sm:px-6">
                          <Link
                            href={`/comercio/dashboard/campanas/${draft ? "nueva" : "detalle"}?id=${p.id}`}
                            aria-label={`${draft ? "Continuar" : "Ver"} ${p.title}`}
                            className={outlineButton}
                          >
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
        )}
      </section>
    </div>
  );
}

/** Lo que la plaza propone: primero lo que falta responder y luego en qué participa el local. */
function PlazaInvitations({ resource }: { resource: ReturnType<typeof useApiResource<Invitation[]>> }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const open = (resource.data ?? []).filter((i) => i.status !== "ENDED");
  const pending = open.filter((i) => i.answer === "INVITED");
  const answered = open.filter((i) => i.answer !== "INVITED");

  async function decline(invitation: Invitation) {
    setError(null);
    setDone(null);
    setSaving(invitation.id);
    try {
      await apiFetch(`/retailer/campaigns/${invitation.id}/answer`, RETAILER_TOKEN_KEY, { method: "POST", body: JSON.stringify({ participate: false }) });
      setDone(`No participas en «${invitation.name}». Si cambias de opinión, puedes sumarte antes de que termine.`);
    } catch (err) {
      setError(errorText(err));
    }
    setSaving(null);
    // La invitación sale de la lista: el foco va al aviso con el resultado.
    notice.current?.focus();
    resource.reload();
  }

  if (resource.failed) return <LoadingState resource={resource} label="las invitaciones de tu plaza" />;
  return (
    <>
      <Notice ref={notice} error={error} done={done} />
      {pending.map((i) => (
        <section key={i.id} aria-label={`Invitación a ${i.name}`} className="flex flex-col gap-4 rounded-lv-lg border border-lv-outline-variant bg-lv-surface-variant p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-headline-sm text-lv-primary wrap-anywhere">
              {i.reminded ? `Tu plaza espera tu respuesta para «${i.name}»` : `Tu plaza te invita a «${i.name}»`}
            </h2>
            <p className="mt-1 text-body-md text-lv-on-surface">
              {dateRange(i.startsAt, i.endsAt)}. Súmate con una de tus promociones{" "}
              {new Date(i.respondBy) > new Date() ? `a más tardar el ${longDay(i.respondBy)}` : `antes de que termine el ${longDay(i.endsAt)}`}.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3">
            <Link href={`/comercio/dashboard/campanas/plaza?id=${i.id}`} aria-label={`Ver invitación a ${i.name}`} className={primaryButton}>Ver invitación</Link>
            <button type="button" disabled={saving !== null} onClick={() => decline(i)} aria-label={`No participar en ${i.name}`} className={outlineButton}>
              {saving === i.id ? "Guardando…" : "No participar"}
            </button>
          </div>
        </section>
      ))}
      {answered.length > 0 && (
        <section aria-labelledby="campanas-plaza" className={`flex flex-col gap-2 p-6 ${card}`}>
          <h2 id="campanas-plaza" className={sectionTitle}>Campañas de tu plaza</h2>
          <ul className="divide-y divide-lv-outline-variant">
            {answered.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="text-title-sm text-lv-on-surface wrap-anywhere">{i.name}</p>
                  <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">
                    {dateRange(i.startsAt, i.endsAt)}
                    {i.promotion && ` · Con «${i.promotion.title}»`}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className={i.answer === "JOINED" ? greenPill : outlinePill}>{i.answer === "JOINED" ? "Participas" : "No participas"}</span>
                  <Link href={`/comercio/dashboard/campanas/plaza?id=${i.id}`} aria-label={`Ver ${i.name}`} className={textLink}>Ver</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
