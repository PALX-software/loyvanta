"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Choice, DeleteDraft } from "../../../../components/portal/campaigns";
import PageHeader from "../../../../components/portal/PageHeader";
import { card, focusRing, outlineButton, page, primaryButton, sectionTitle, textLink } from "../../../../components/portal/styles";
import TextArea from "../../../../components/portal/TextArea";
import TextField from "../../../../components/portal/TextField";
import { ADMIN_TOKEN_KEY, ApiError, apiFetch, errorText } from "../../../../lib/api";
import { dateRange, endOfDay, longDay, plazaDay, plural, startOfDay, type PlazaCampaign } from "../../../../lib/campaigns";
import { useQueryParam } from "../../../../lib/queryParam";
import { LoadingState, useApiResource } from "../../../../lib/resource";

const LIST = "/admin/dashboard/campanas";
const back = { href: LIST, label: "Campañas" };

interface Store { id: string; name: string; category: string; active: boolean; retailer: { id: string } | null }
interface Detail extends PlazaCampaign { stores: { id: string }[] }

/** `?id=` continúa un borrador o cambia una campaña enviada. */
export default function NewCampaignPage() {
  const id = useQueryParam("id");
  if (id === null) return <div className={page}><p role="status" className="text-body-md text-lv-on-surface-variant">Cargando…</p></div>;
  return id ? <EditCampaign key={id} id={id} /> : <WithStores />;
}

function EditCampaign({ id }: { id: string }) {
  const resource = useApiResource<Detail>("admin", `/admin/campaigns/${encodeURIComponent(id)}`);
  if (!resource.data) return <div className={page}><PageHeader title="Campaña" back={back} /><LoadingState resource={resource} label="la campaña" /></div>;
  return <WithStores campaign={resource.data} />;
}

function WithStores({ campaign }: { campaign?: Detail }) {
  const resource = useApiResource<Store[]>("admin", "/admin/stores");
  if (!resource.data) return <div className={page}><PageHeader title="Campaña" back={back} /><LoadingState resource={resource} label="los locales" /></div>;
  return <CampaignForm campaign={campaign} stores={resource.data} />;
}

function CampaignForm({ campaign, stores }: { campaign?: Detail; stores: Store[] }) {
  const router = useRouter();
  const [today] = useState(() => plazaDay(new Date()));
  const isDraft = campaign?.status === "DRAFT";
  const sent = !!campaign && !isDraft;
  const invited = new Set(sent ? campaign.stores.map((s) => s.id) : []);

  // Solo puede responder un local activo cuyo locatario ya tiene acceso.
  const available = stores.filter((s) => s.active && s.retailer);
  const withoutAccess = stores.filter((s) => s.active && !s.retailer).length;
  const categories = [...new Set(available.map((s) => s.category))].sort((a, b) => a.localeCompare(b, "es"));

  const [form, setForm] = useState(() => ({
    name: campaign?.name ?? "",
    description: campaign?.description ?? "",
    request: campaign?.request ?? "",
    startsOn: campaign ? plazaDay(campaign.startsAt) : "",
    endsOn: campaign ? plazaDay(campaign.endsAt) : "",
    respondOn: campaign ? plazaDay(campaign.respondBy) : "",
  }));
  const [mode, setMode] = useState<"all" | "category" | "pick">(campaign ? "pick" : "all");
  const [chosenCategories, setChosenCategories] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>(() => (campaign?.stores ?? []).map((s) => s.id).filter((id) => available.some((s) => s.id === id)));
  const [saving, setSaving] = useState<"send" | "draft" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const storeIds = available
    .filter((s) => mode === "all" || (mode === "category" ? chosenCategories.includes(s.category) : picked.includes(s.id)))
    .map((s) => s.id);
  const added = storeIds.filter((id) => !invited.has(id)).length;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const draft = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "draft";
    setError(null);
    if (!draft && !sent && storeIds.length === 0) return setError("Elige al menos un local para invitar.");
    setSaving(draft ? "draft" : "send");
    const texts = { name: form.name, description: form.description, request: form.request, respondBy: endOfDay(form.respondOn), storeIds };
    try {
      const saved = await apiFetch<{ id?: string }>(campaign ? `/admin/campaigns/${campaign.id}` : "/admin/campaigns", ADMIN_TOKEN_KEY, {
        method: campaign ? "PUT" : "POST",
        body: JSON.stringify(sent ? texts : { ...texts, startsAt: startOfDay(form.startsOn), endsAt: endOfDay(form.endsOn), draft }),
      });
      router.push(draft ? LIST : `${LIST}/detalle?id=${campaign?.id ?? saved.id}`);
    } catch (err) {
      setSaving(null);
      const unsure = !(err instanceof ApiError) && !sent && !(isDraft && draft);
      setError(unsure ? "No pudimos confirmar si se guardó. Revisa Campañas antes de intentarlo de nuevo." : errorText(err));
    }
  }

  async function removeDraft() {
    if (!campaign) return;
    setError(null);
    setSaving("delete");
    try {
      await apiFetch(`/admin/campaigns/${campaign.id}`, ADMIN_TOKEN_KEY, { method: "DELETE" });
      router.push(LIST);
    } catch (err) {
      setSaving(null);
      setError(errorText(err));
    }
  }

  if (campaign?.status === "ENDED") {
    return (
      <div className={page}>
        <PageHeader title={campaign.name} back={{ href: `${LIST}/detalle?id=${campaign.id}`, label: "Resultados" }} />
        <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>Esta campaña ya terminó, así que no se puede cambiar.</p>
      </div>
    );
  }

  const starts = form.startsOn ? longDay(startOfDay(form.startsOn)) : null;
  const steps = [
    ["Invitas a los locales", "Cada locatario recibe la invitación en su portal."],
    ["Cada local se suma", "Con una promoción suya y el costo en puntos que decida."],
    [starts ? `Empieza el ${starts}` : "Empieza la campaña", "Los socios ven juntas todas las promociones."],
  ];

  return (
    <form onSubmit={submit} className={page}>
      <PageHeader
        title={isDraft ? "Continuar borrador" : sent ? "Editar campaña" : "Nueva campaña"}
        back={sent ? { href: `${LIST}/detalle?id=${campaign.id}`, label: campaign.name } : back}
        description={sent ? "Los campos con * son necesarios." : "Los campos con * son necesarios, también para guardar un borrador."}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="la-campana" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="la-campana" className={sectionTitle}>1. La campaña</h2>
            <TextField label="Nombre" value={form.name} onChange={set("name")} minLength={2} maxLength={80} required />
            <TextArea label="Descripción para los socios" value={form.description} onChange={set("description")} minLength={2} maxLength={300} required />
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Empieza" type="date" min={sent ? undefined : today} max="9999-12-31" value={form.startsOn} onChange={set("startsOn")} required disabled={sent} />
              <TextField label="Termina" type="date" min={form.startsOn > today ? form.startsOn : today} max="9999-12-31" value={form.endsOn} onChange={set("endsOn")} required disabled={sent} />
            </div>
            {sent && <p className="text-body-md text-lv-on-surface-variant">Las fechas no cambian porque los locales ya recibieron la invitación con ellas.</p>}
          </section>

          <section aria-labelledby="locales" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="locales" className={sectionTitle}>2. Locales invitados</h2>
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-label-lg text-lv-on-surface">{sent ? "Invita a más locales" : "A quién invitas"}</legend>
              <Choice name="mode" checked={mode === "all"} onChange={() => setMode("all")} label="Todos los locales" detail={plural(available.length, "local puede recibirla", "locales pueden recibirla")} />
              <Choice name="mode" checked={mode === "category"} onChange={() => setMode("category")} label="Por categoría" />
              {mode === "category" && (
                <Checks legend="Categorías" options={categories.map((c) => ({ id: c, label: c, detail: plural(available.filter((s) => s.category === c).length, "local", "locales") }))} checked={chosenCategories} onToggle={(c) => setChosenCategories((l) => toggle(l, c))} />
              )}
              <Choice name="mode" checked={mode === "pick"} onChange={() => setMode("pick")} label="Elegir locales" />
              {mode === "pick" && (
                <Checks legend="Locales" options={available.map((s) => ({ id: s.id, label: s.name, detail: invited.has(s.id) ? "Ya invitado" : s.category, locked: invited.has(s.id) }))} checked={picked} onToggle={(id) => setPicked((l) => toggle(l, id))} />
              )}
            </fieldset>
            {withoutAccess > 0 && (
              <p className="text-body-md text-lv-on-surface-variant">
                {plural(withoutAccess, "local no aparece porque su locatario aún no tiene acceso al portal.", "locales no aparecen porque su locatario aún no tiene acceso al portal.")}{" "}
                <Link href="/admin/dashboard/locatarios" className={textLink}>Dar acceso</Link>
              </p>
            )}
          </section>

          <section aria-labelledby="invitacion" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 id="invitacion" className={sectionTitle}>3. Invitación</h2>
            <TextArea label="Qué pides a los locatarios" placeholder="Ej. Un descuento de al menos 15% o un beneficio sin compra mínima." value={form.request} onChange={set("request")} minLength={2} maxLength={500} required />
            <div>
              <TextField label="Responder a más tardar el" type="date" min={sent && form.respondOn < today ? form.respondOn : today} max={form.endsOn || "9999-12-31"} value={form.respondOn} onChange={set("respondOn")} required className="sm:w-64" aria-describedby="responder-ayuda" />
              <p id="responder-ayuda" className="mt-1 text-body-md text-lv-on-surface-variant">Es una guía: pueden sumarse después, mientras dure la campaña.</p>
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-4 lg:sticky lg:top-6">
          <section aria-labelledby="vista" className="flex flex-col gap-3">
            <h2 id="vista" className="text-label-lg text-lv-on-surface">Así la verán los socios</h2>
            <div className="flex flex-col gap-1 rounded-lv-lg bg-lv-primary p-5 text-lv-on-primary">
              <p className="font-display text-headline-sm wrap-anywhere">{form.name || "Nombre de la campaña"}</p>
              <p className="text-body-md wrap-anywhere">{form.description || "Descripción para los socios."}</p>
              {form.startsOn && form.endsOn >= form.startsOn && <p className="text-body-sm">{dateRange(startOfDay(form.startsOn), endOfDay(form.endsOn))}</p>}
            </div>
          </section>
          {!sent && (
            <ol className="flex flex-col gap-4 py-2">
              {steps.map(([title, text], i) => (
                <li key={i} className="flex gap-3">
                  <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lv-full bg-lv-surface-variant text-label-md text-lv-primary">{i + 1}</span>
                  <span>
                    <span className="block text-title-sm text-lv-on-surface">{title}</span>
                    <span className="block text-body-md text-lv-on-surface-variant">{text}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
          <button type="submit" value="send" disabled={saving !== null} className={primaryButton}>
            {saving === "send" ? "Guardando…" : sent ? (added > 0 ? `Guardar e invitar a ${plural(added, "local", "locales")}` : "Guardar cambios") : `Invitar a ${plural(storeIds.length, "local", "locales")}`}
          </button>
          {!sent && <button type="submit" value="draft" disabled={saving !== null} className={outlineButton}>{saving === "draft" ? "Guardando…" : "Guardar borrador"}</button>}
          {isDraft && <DeleteDraft disabled={saving !== null} deleting={saving === "delete"} onDelete={removeDraft} />}
        </div>
      </div>
    </form>
  );
}

function Checks({ legend, options, checked, onToggle }: {
  legend: string; options: { id: string; label: string; detail: string; locked?: boolean }[]; checked: string[]; onToggle: (id: string) => void;
}) {
  if (options.length === 0) return <p className="px-4 text-body-md text-lv-on-surface-variant">No hay locales que puedan recibirla.</p>;
  return (
    <fieldset className="max-h-80 overflow-y-auto rounded-lv-md border border-lv-outline-variant px-4">
      <legend className="sr-only">{legend}</legend>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.id} className={`flex min-h-12 items-center gap-3 py-2 text-body-md text-lv-on-surface ${o.locked ? "" : "cursor-pointer"}`}>
            <input type="checkbox" checked={o.locked || checked.includes(o.id)} disabled={o.locked} onChange={() => onToggle(o.id)} className={`h-5 w-5 shrink-0 accent-lv-primary ${focusRing}`} />
            <span className="min-w-0 flex-1 wrap-anywhere">{o.label} <span className="text-lv-on-surface-variant">· {o.detail}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
