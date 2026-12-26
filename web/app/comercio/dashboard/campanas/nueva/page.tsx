"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Choice, DeleteDraft } from "../../../../components/portal/campaigns";
import PageHeader from "../../../../components/portal/PageHeader";
import { amberPill, card, outlineButton, page, primaryButton, sectionTitle } from "../../../../components/portal/styles";
import TextArea from "../../../../components/portal/TextArea";
import TextField from "../../../../components/portal/TextField";
import { ApiError, apiFetch, errorText, RETAILER_TOKEN_KEY } from "../../../../lib/api";
import {
  audience, BENEFIT_TYPES, dateRange, endOfDay, longDay, number, plazaDay, shortDate, startOfDay, type BenefitType, type Invitation, type Promotion,
} from "../../../../lib/campaigns";
import { useQueryParam } from "../../../../lib/queryParam";
import { LoadingState, useApiResource } from "../../../../lib/resource";

const LIST = "/comercio/dashboard/campanas";
const back = { href: LIST, label: "Campañas" };

/** `?id=` cambia una promoción o continúa un borrador; `?campana=` crea una para sumarse a esa campaña de la plaza. */
export default function NewPromotionPage() {
  const id = useQueryParam("id");
  const campaignId = useQueryParam("campana");
  if (id) return <EditPromotion key={id} id={id} />;
  if (campaignId) return <PromotionForCampaign key={campaignId} id={campaignId} />;
  if (id === null) return <Loading />;
  return <PromotionForm />;
}

const Loading = () => <div className={page}><p role="status" className="text-body-md text-lv-on-surface-variant">Cargando…</p></div>;

function EditPromotion({ id }: { id: string }) {
  const resource = useApiResource<Promotion>("retailer", `/retailer/promotions/${encodeURIComponent(id)}`);
  if (!resource.data) return <div className={page}><PageHeader title="Promoción" back={back} /><LoadingState resource={resource} label="la promoción" /></div>;
  return <PromotionForm promotion={resource.data} />;
}

function PromotionForCampaign({ id }: { id: string }) {
  const resource = useApiResource<Invitation>("retailer", `/retailer/campaigns/${encodeURIComponent(id)}`);
  if (!resource.data) return <div className={page}><PageHeader title="Nueva promoción" back={back} /><LoadingState resource={resource} label="la campaña de tu plaza" /></div>;
  if (!resource.data.canAnswer) {
    return (
      <div className={page}>
        <PageHeader title="Nueva promoción" back={back} />
        <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>
          {resource.data.status === "ENDED" ? `«${resource.data.name}» ya terminó.` : `Tu local ya participa en «${resource.data.name}».`}
        </p>
      </div>
    );
  }
  return <PromotionForm campaign={resource.data} />;
}

function PromotionForm({ promotion, campaign }: { promotion?: Promotion; campaign?: Invitation }) {
  const router = useRouter();
  const [today] = useState(() => plazaDay(new Date()));
  const [form, setForm] = useState(() => ({
    type: promotion?.type ?? ("PERK" as BenefitType),
    title: promotion?.title ?? "",
    value: promotion?.value ?? "",
    description: promotion?.description ?? "",
    pointsCost: promotion ? String(promotion.pointsCost) : "",
    maxClaims: promotion?.maxClaims ? String(promotion.maxClaims) : "",
    startsOn: promotion ? plazaDay(promotion.startsAt) : campaign && plazaDay(campaign.startsAt) > today ? plazaDay(campaign.startsAt) : today,
    endsOn: promotion ? plazaDay(promotion.expiresAt) : campaign ? plazaDay(campaign.endsAt) : "",
    minTier: promotion?.minTier ?? null,
  }));
  const [saving, setSaving] = useState<"publish" | "draft" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K) => (value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const isDraft = promotion?.status === "DRAFT";
  const published = !!promotion && !isDraft;
  const blocked = published && (promotion.claimed > 0 || promotion.status === "ENDED");
  const later = form.startsOn > today;
  // Una promoción que ya empezó conserva su fecha de inicio.
  const firstDay = promotion && plazaDay(promotion.startsAt) < today && !isDraft ? plazaDay(promotion.startsAt) : today;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const draft = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "draft";
    setError(null);
    if (campaign && (form.startsOn > plazaDay(campaign.endsAt) || form.endsOn < plazaDay(campaign.startsAt))) {
      return setError(`Elige fechas que coincidan con las de la campaña: ${dateRange(campaign.startsAt, campaign.endsAt)}.`);
    }
    setSaving(draft ? "draft" : "publish");
    // El mismo día conserva la hora original: así la API sabe que no cambió.
    const sameDay = (iso: string | undefined, day: string) => (iso && plazaDay(iso) === day ? iso : null);
    let saved: Promotion;
    try {
      saved = await apiFetch<Promotion>(promotion ? `/retailer/promotions/${promotion.id}` : "/retailer/promotions", RETAILER_TOKEN_KEY, {
        method: promotion ? "PUT" : "POST",
        body: JSON.stringify({
          type: form.type,
          title: form.title,
          value: form.value,
          description: form.description,
          pointsCost: Number(form.pointsCost),
          maxClaims: form.maxClaims ? Number(form.maxClaims) : null,
          minTier: form.minTier,
          startsAt: sameDay(promotion?.startsAt, form.startsOn) ?? startOfDay(form.startsOn),
          expiresAt: sameDay(promotion?.expiresAt, form.endsOn) ?? endOfDay(form.endsOn),
          draft,
        }),
      });
    } catch (err) {
      setSaving(null);
      setError(err instanceof ApiError || promotion ? errorText(err) : "No pudimos confirmar si se guardó. Revisa Campañas antes de intentarlo de nuevo.");
      return;
    }
    if (!campaign || draft) return router.push(draft ? LIST : `${LIST}/detalle?id=${saved.id}`);
    try {
      await apiFetch(`/retailer/campaigns/${campaign.id}/answer`, RETAILER_TOKEN_KEY, { method: "POST", body: JSON.stringify({ participate: true, promotionId: saved.id }) });
      router.push(`${LIST}/plaza?id=${campaign.id}`);
    } catch {
      // Ya está publicada: se confirma desde la invitación, sin crear otra.
      router.push(`${LIST}/plaza?id=${campaign.id}&promocion=${saved.id}`);
    }
  }

  async function removeDraft() {
    if (!promotion) return;
    setError(null);
    setSaving("delete");
    try {
      await apiFetch(`/retailer/promotions/${promotion.id}`, RETAILER_TOKEN_KEY, { method: "DELETE" });
      router.push(LIST);
    } catch (err) {
      setSaving(null);
      setError(errorText(err));
    }
  }

  const title = isDraft ? "Continuar borrador" : promotion ? "Editar promoción" : "Nueva promoción";
  if (blocked) {
    return (
      <div className={page}>
        <PageHeader title={title} back={{ href: `${LIST}/detalle?id=${promotion.id}`, label: promotion.title }} />
        <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>
          {promotion.status === "ENDED"
            ? "Esta promoción ya terminó. Crea una nueva."
            : "Un socio ya obtuvo esta promoción, así que sus condiciones no cambian. Desde su página puedes subir el límite de cupones, pausarla o terminarla."}
        </p>
      </div>
    );
  }

  const publishLabel = campaign ? "Publicar y participar" : published ? "Guardar cambios" : later ? "Programar promoción" : "Publicar promoción";
  return (
    <form onSubmit={submit} className={page}>
      <PageHeader
        title={title}
        back={back}
        description={campaign ? `Para sumarte a «${campaign.name}» (${dateRange(campaign.startsAt, campaign.endsAt)}). Tu plaza pide: ${campaign.request}` : published ? "Los campos con * son necesarios." : "Los campos con * son necesarios, también para guardar un borrador."}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="ofreces" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="ofreces" className={sectionTitle}>1. Qué ofreces</h2>
            <fieldset>
              <legend className="mb-2 text-label-lg text-lv-on-surface">Tipo de beneficio</legend>
              <div className="grid gap-3 xl:grid-cols-3">
                {BENEFIT_TYPES.map((t) => (
                  <Choice key={t.value} name="type" checked={form.type === t.value} onChange={() => set("type")(t.value)} label={t.label} detail={t.detail} />
                ))}
              </div>
            </fieldset>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Título" value={form.title} onChange={set("title")} minLength={2} maxLength={120} required />
              <TextField label="Qué recibe el socio" placeholder={BENEFIT_TYPES.find((t) => t.value === form.type)?.example} value={form.value} onChange={set("value")} maxLength={40} required />
            </div>
            <TextArea label="Descripción" value={form.description} onChange={set("description")} minLength={2} maxLength={500} required />
          </section>

          <section aria-labelledby="puntos" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="puntos" className={sectionTitle}>2. Puntos y cupones</h2>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Costo en puntos" type="number" inputMode="numeric" min="1" max="1000000" value={form.pointsCost} onChange={set("pointsCost")} required />
              <div>
                <TextField label="Límite de cupones (opcional)" type="number" inputMode="numeric" min="1" max="1000000" value={form.maxClaims} onChange={set("maxClaims")} aria-describedby="limite-ayuda" />
                <p id="limite-ayuda" className="mt-1 text-body-md text-lv-on-surface-variant">Sin límite si lo dejas vacío.</p>
              </div>
            </div>
            <p className="text-body-md text-lv-on-surface-variant">Cada socio puede obtenerla una sola vez.</p>
          </section>

          <section aria-labelledby="fechas" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="fechas" className={sectionTitle}>3. Fechas y socios</h2>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Empieza" type="date" min={firstDay} max="9999-12-31" value={form.startsOn} onChange={set("startsOn")} required />
              <div>
                <TextField label="Termina" type="date" min={form.startsOn > today ? form.startsOn : today} max="9999-12-31" value={form.endsOn} onChange={set("endsOn")} required aria-describedby="termina-ayuda" />
                <p id="termina-ayuda" className="mt-1 text-body-md text-lv-on-surface-variant">Los cupones también vencen este día.</p>
              </div>
            </div>
            <fieldset>
              <legend className="mb-2 text-label-lg text-lv-on-surface">Quién la puede obtener</legend>
              <div className="grid gap-3 xl:grid-cols-3">
                {([null, "GOLD", "PLATINUM"] as const).map((tier) => (
                  <Choice key={tier ?? "ALL"} name="minTier" checked={form.minTier === tier} onChange={() => set("minTier")(tier)} label={audience(tier)} />
                ))}
              </div>
            </fieldset>
          </section>
        </div>

        <div className="flex flex-col gap-4 lg:sticky lg:top-6">
          <section aria-labelledby="vista" className="flex flex-col gap-3">
            <h2 id="vista" className="text-label-lg text-lv-on-surface">Así la verá el socio</h2>
            <div className={`flex flex-col items-start gap-2 p-5 ${card}`}>
              <span className={amberPill}>{form.value || "Qué recibe"}</span>
              <p className="font-display text-headline-sm text-lv-on-surface wrap-anywhere">{form.title || "Título de tu promoción"}</p>
              <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{form.description || "Descripción de lo que ofreces."}</p>
              <p className="text-body-sm text-lv-on-surface-variant">{form.endsOn ? `Vence el ${shortDate(endOfDay(form.endsOn))}` : "Fecha en que vence"}</p>
              <p className="font-mono text-mono-md text-lv-primary">{form.pointsCost ? `${number(Number(form.pointsCost))} pts` : "Costo en puntos"}</p>
            </div>
          </section>
          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
          <button type="submit" value="publish" disabled={saving !== null} className={primaryButton}>{saving === "publish" ? "Guardando…" : publishLabel}</button>
          {!published && !campaign && (
            <button type="submit" value="draft" disabled={saving !== null} className={outlineButton}>{saving === "draft" ? "Guardando…" : "Guardar borrador"}</button>
          )}
          {isDraft && (
            <DeleteDraft disabled={saving !== null} deleting={saving === "delete"} onDelete={removeDraft} />
          )}
          <p className="text-body-md text-lv-on-surface-variant">
            {later ? `Empieza sola el ${longDay(startOfDay(form.startsOn))}. ` : ""}Puedes cambiarla hasta que un socio la obtenga.
          </p>
        </div>
      </div>
    </form>
  );
}
