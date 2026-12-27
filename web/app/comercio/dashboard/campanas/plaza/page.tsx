"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Choice, DataList, Notice, StatusPill } from "../../../../components/portal/campaigns";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, insetCard, outlineButton, page, primaryButton, sectionTitle, textLink } from "../../../../components/portal/styles";
import { apiFetch, errorText, RETAILER_TOKEN_KEY } from "../../../../lib/api";
import { dateRange, longDay, number, shortDate, type Invitation, type Promotion } from "../../../../lib/campaigns";
import { useQueryParam } from "../../../../lib/queryParam";
import { LoadingState, useApiResource } from "../../../../lib/resource";

const LIST = "/comercio/dashboard/campanas";
const back = { href: LIST, label: "Campañas" };

interface Detail extends Invitation {
  invited: number;
  joined: number;
  /** Promociones del local que coinciden con las fechas de la campaña. */
  promotions: Option[];
}

/** `busyWith`: otra campaña de la plaza en la que ya participa en esas fechas. */
type Option = Promotion & { busyWith: string | null };

export default function PlazaInvitationPage() {
  const id = useQueryParam("id");
  const promotionId = useQueryParam("promocion");
  if (!id) {
    return (
      <div className={page}>
        <PageHeader title="Campaña de tu plaza" back={back} />
        {id === "" && <p className="text-body-md text-lv-on-surface-variant">Elige una invitación en Campañas.</p>}
      </div>
    );
  }
  return <PlazaInvitation key={id} id={id} created={promotionId || null} />;
}

/** Qué impide participar con esta promoción, o en qué se distingue de la campaña. */
function promotionNote(p: Option, campaign: Detail) {
  if (p.busyWith) return `Ya participa en «${p.busyWith}» en esas fechas`;
  if (p.status === "PAUSED") return "Reactívala para participar con ella";
  if (p.status === "SOLD_OUT") return "Sube su límite para participar con ella";
  if (new Date(p.expiresAt) < new Date(campaign.endsAt)) return `Termina el ${longDay(p.expiresAt)}, antes que la campaña`;
  if (new Date(p.startsAt) > new Date(campaign.startsAt)) return `Empieza el ${longDay(p.startsAt)}, después que la campaña`;
  return dateRange(p.startsAt, p.expiresAt);
}

const usable = (p: Option) => !p.busyWith && (p.status === "ACTIVE" || p.status === "SCHEDULED");

function PlazaInvitation({ id, created }: { id: string; created: string | null }) {
  const resource = useApiResource<Detail>("retailer", `/retailer/campaigns/${encodeURIComponent(id)}`);
  const router = useRouter();
  const [picked, setPicked] = useState<string | null>(created);
  const [saving, setSaving] = useState<"join" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const c = resource.last;

  if (!c) {
    return (
      <div className={page}>
        <PageHeader title="Campaña de tu plaza" back={back} />
        {resource.error?.status === 404
          ? <p className="text-body-md text-lv-on-surface-variant">No encontramos esa invitación.</p>
          : <LoadingState resource={resource} label="la invitación" />}
      </div>
    );
  }

  const unconfirmed = !!created && !done && c.canAnswer && c.promotion?.id !== created;
  const selected = picked ?? c.promotion?.id ?? c.promotions.find(usable)?.id ?? "NEW";

  async function answer(body: { participate: true; promotionId: string } | { participate: false }) {
    setError(null);
    setDone(null);
    setSaving(body.participate ? "join" : "decline");
    try {
      await apiFetch(`/retailer/campaigns/${id}/answer`, RETAILER_TOKEN_KEY, { method: "POST", body: JSON.stringify(body) });
      setDone(body.participate ? "Listo, tu local participa en esta campaña." : "Tu local no participa en esta campaña.");
      if (created) router.replace(`${LIST}/plaza?id=${id}`);
    } catch (err) {
      setError(errorText(err));
    }
    setSaving(null);
    notice.current?.focus();
    resource.reload();
  }

  const joined = c.answer === "JOINED";
  const same = joined && selected === c.promotion?.id;

  return (
    <div className={page}>
      <PageHeader title={c.name} badge={<StatusPill status={c.status} />} back={back} description={`Campaña de tu plaza · ${dateRange(c.startsAt, c.endsAt)}`} />

      <Notice ref={notice} error={error ?? (unconfirmed ? "Tu promoción ya está publicada, pero falta confirmar que participas con ella." : null)} done={done} />
      {resource.failed && <LoadingState resource={resource} label="la invitación actualizada" />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          {(joined || c.answer === "DECLINED") && (
            <p className={`p-5 text-body-lg text-lv-on-surface wrap-anywhere ${insetCard}`}>
              {joined ? <>Participas con <strong className="text-title-md">«{c.promotion?.title}»</strong>.</> : "Respondiste que no participas."}{" "}
              {joined && c.promotion && !["ACTIVE", "SCHEDULED"].includes(c.promotion.status) && "Los socios no la ven en la campaña porque no está activa. "}
              {joined && c.promotion && <Link href={`${LIST}/detalle?id=${c.promotion.id}`} className={textLink}>Ver resultados</Link>}
            </p>
          )}

          {c.canAnswer ? (
            <>
              <fieldset className={`p-6 ${card}`}>
                <legend className="sr-only">Con qué promoción participas</legend>
                <p aria-hidden className={`mb-4 ${sectionTitle}`}>{joined ? "Cambiar de promoción" : "Con qué promoción participas"}</p>
                <div className="flex flex-col gap-3">
                  {c.promotions.map((p) => (
                    <Choice
                      key={p.id}
                      name="promotion"
                      checked={selected === p.id}
                      disabled={!usable(p)}
                      onChange={() => setPicked(p.id)}
                      label={p.title}
                      detail={`${number(p.pointsCost)} pts · ${promotionNote(p, c)}`}
                      extra={<StatusPill status={p.status} />}
                    />
                  ))}
                  <Choice name="promotion" checked={selected === "NEW"} onChange={() => setPicked("NEW")} label="Crear una promoción nueva" detail="Con las fechas de la campaña ya puestas" />
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-3">
                {selected === "NEW" ? (
                  <Link href={`${LIST}/nueva?campana=${c.id}`} className={primaryButton}>Crear promoción</Link>
                ) : (
                  <button type="button" disabled={saving !== null || same} onClick={() => answer({ participate: true, promotionId: selected })} className={primaryButton}>
                    {saving === "join" ? "Guardando…" : joined ? "Cambiar promoción" : "Participar"}
                  </button>
                )}
                {c.answer !== "DECLINED" && !(joined && c.status === "ACTIVE") && (
                  <button type="button" disabled={saving !== null} onClick={() => answer({ participate: false })} className={outlineButton}>
                    {saving === "decline" ? "Guardando…" : joined ? "Dejar de participar" : "No participar"}
                  </button>
                )}
              </div>
              <p className="text-body-md text-lv-on-surface-variant">
                Tú decides el costo en puntos y el límite de cupones.{" "}
                {c.status === "SCHEDULED" ? `Si te sumas, puedes cambiar de promoción o dejar de participar hasta que empiece el ${longDay(c.startsAt)}.` : "La campaña ya empezó: si te sumas, tu participación queda hasta que termine."}
              </p>
            </>
          ) : (
            <p className="text-body-md text-lv-on-surface-variant">
              {c.status === "ENDED" ? "Esta campaña ya terminó." : "La campaña ya empezó, así que tu participación no se puede cambiar. Si tu promoción termina antes, podrás sumar otra."}
            </p>
          )}
        </div>

        <section aria-labelledby="pide" className={`flex flex-col gap-4 p-6 ${card}`}>
          <h2 id="pide" className={sectionTitle}>Qué pide la plaza</h2>
          <p className="whitespace-pre-line text-body-lg text-lv-on-surface wrap-anywhere">{c.request}</p>
          <DataList rows={[
            ["Responde a más tardar", shortDate(c.respondBy)],
            ["Locales que participan", `${number(c.joined)} de ${number(c.invited)}`],
          ]} />
          <div>
            <h3 className="text-label-lg text-lv-on-surface">Lo que leen los socios</h3>
            <p className="mt-1 text-body-md text-lv-on-surface-variant wrap-anywhere">{c.description}</p>
          </div>
        </section>
      </div>
    </div>
  );
}
