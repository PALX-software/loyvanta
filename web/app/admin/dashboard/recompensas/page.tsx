"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import PageHeader from "../../../components/portal/PageHeader";
import TextField from "../../../components/portal/TextField";
import { amberPill, card, dangerButton, field, fieldLabel, greenPill, outlineButton, outlinePill, page, primaryButton, sectionTitle } from "../../../components/portal/styles";
import { ADMIN_TOKEN_KEY, ApiError, apiFetch, errorText } from "../../../lib/api";
import { LoadingState, useApiResource } from "../../../lib/resource";

interface Reward {
  id: string;
  title: string;
  description: string;
  value: string;
  /** null: no se ofrece por puntos (retirada, o cupón que nunca tuvo costo). */
  pointsCost: number | null;
  expiresAt: string;
  store: { id: string; name: string; active: boolean } | null;
  claimed: number;
}

const TYPES = [
  { value: "PERK", label: "Beneficio", example: "Ej. 1 café" },
  { value: "DISCOUNT", label: "Descuento", example: "Ej. 20%" },
  { value: "CASHBACK", label: "Bonificación", example: "Ej. $100" },
];

const emptyForm = { title: "", description: "", type: "PERK", value: "", pointsCost: "", expiresAt: "", storeId: "" };

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const isExpired = (r: Reward) => new Date(r.expiresAt) < new Date();

function RewardStatus({ reward }: { reward: Reward }) {
  if (reward.pointsCost === null) return <span className={outlinePill}>Fuera del catálogo</span>;
  if (isExpired(reward)) return <span className={amberPill}>Vencida</span>;
  if (reward.store && !reward.store.active) return <span className={outlinePill}>Local inactivo</span>;
  return <span className={greenPill}>En el catálogo</span>;
}

export default function RecompensasPage() {
  const resource = useApiResource<Reward[]>("admin", "/admin/rewards");
  const stores = useApiResource<{ id: string; name: string; active: boolean }[]>("admin", "/admin/stores");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const rewards = resource.data;
  const set = (key: keyof typeof emptyForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  function closeForm() {
    // El formulario desaparece: el foco vuelve al botón que lo abre, ya montado.
    flushSync(() => setShowForm(false));
    newButton.current?.focus();
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setError(null);
    setDone(null);
    setSaving(true);
    try {
      await action();
      setDone(success);
      resource.reload();
      return true;
    } catch (err) {
      setError(errorText(err));
      // Sin respuesta, pudo haberse aplicado: la lista muestra lo que quedó.
      if (!(err instanceof ApiError)) resource.reload();
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function createReward(e: React.FormEvent) {
    e.preventDefault();
    const created = await run(
      () =>
        apiFetch("/admin/rewards", ADMIN_TOKEN_KEY, {
          method: "POST",
          body: JSON.stringify({
            ...form,
            storeId: form.storeId || null,
            pointsCost: Number(form.pointsCost),
            // Hasta el final del día elegido, en la hora de quien publica.
            expiresAt: new Date(`${form.expiresAt}T23:59:59`).toISOString(),
          }),
        }),
      `«${form.title}» ya está en el catálogo.`
    );
    if (!created) return;
    setForm(emptyForm);
    closeForm();
  }

  async function withdraw(reward: Reward) {
    await run(
      () => apiFetch(`/admin/rewards/${reward.id}/withdraw`, ADMIN_TOKEN_KEY, { method: "POST" }),
      `«${reward.title}» se retiró del catálogo.`
    );
    // La lista se recarga: el foco va al aviso con el resultado, que permanece.
    stopConfirming("aviso-recompensas");
  }

  function stopConfirming(focusId: string) {
    // La confirmación desaparece con el foco dentro: se lleva a un elemento que sigue en la página.
    flushSync(() => setConfirming(null));
    document.getElementById(focusId)?.focus();
  }

  return (
    <div className={page}>
      <PageHeader
        title="Recompensas"
        description="Lo que los socios pueden obtener con sus puntos. Las promociones de los locatarios están en Campañas."
        action={
          !showForm && (
            <button ref={newButton} type="button" onClick={() => setShowForm(true)} className={primaryButton}>Nueva recompensa</button>
          )
        }
      />

      {showForm && (
        <form onSubmit={createReward} aria-labelledby="nueva-recompensa" className={`grid gap-5 p-6 sm:grid-cols-2 ${card}`}>
          <div className="sm:col-span-2">
            <h2 id="nueva-recompensa" className={sectionTitle}>Nueva recompensa</h2>
            <p className="mt-1 text-body-md text-lv-on-surface-variant">
              Los campos con * son necesarios. Si es de un local, acuérdala antes con su locatario. Una vez publicada no se puede editar, solo retirar.
            </p>
          </div>
          <TextField label="Título" value={form.title} onChange={set("title")} minLength={2} maxLength={120} required autoFocus />
          <label className={fieldLabel}>
            Dónde se usa
            <select value={form.storeId} onChange={(e) => set("storeId")(e.target.value)} className={field}>
              <option value="">En toda la plaza</option>
              {stores.data?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <TextField label="Descripción" value={form.description} onChange={set("description")} minLength={2} maxLength={500} required className="sm:col-span-2" />
          <label className={fieldLabel}>
            Tipo
            <select value={form.type} onChange={(e) => set("type")(e.target.value)} className={field}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <TextField label="Qué recibe el socio" placeholder={TYPES.find((t) => t.value === form.type)?.example} value={form.value} onChange={set("value")} maxLength={40} required />
          <TextField label="Costo en puntos" type="number" min="1" max="1000000" value={form.pointsCost} onChange={set("pointsCost")} required />
          <TextField label="Vigencia hasta" type="date" min={localToday()} max="9999-12-31" value={form.expiresAt} onChange={set("expiresAt")} required />
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Publicando…" : "Publicar recompensa"}</button>
            <button type="button" onClick={closeForm} className={outlineButton}>Cancelar</button>
          </div>
        </form>
      )}

      <div id="aviso-recompensas" tabIndex={-1} className="text-body-md outline-none">
        {error && <p role="alert" className="text-lv-error">{error}</p>}
        <p role="status" className="text-lv-primary empty:hidden">{done}</p>
      </div>

      {!rewards ? (
        <div className={`p-6 ${card}`}><LoadingState resource={resource} label="las recompensas" /></div>
      ) : rewards.length === 0 ? (
        <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>
          Tu catálogo está vacío. Publica una recompensa para que los socios tengan en qué usar sus puntos.
        </p>
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {rewards.map((r) => (
            <li key={r.id} className={`flex flex-col gap-3 p-5 ${card}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <RewardStatus reward={r} />
                {r.pointsCost !== null && <span className="font-mono text-mono-md text-lv-primary">{r.pointsCost.toLocaleString("es-MX")} pts</span>}
              </div>
              <h2 className="font-display text-headline-sm text-lv-on-surface wrap-anywhere">{r.title}</h2>
              <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{r.description}</p>
              <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">
                {r.value} · {r.store?.name ?? "Toda la plaza"} · Hasta el{" "}
                {new Date(r.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" })} · Obtenida{" "}
                {r.claimed === 1 ? "1 vez" : `${r.claimed.toLocaleString("es-MX")} veces`}
              </p>
              {r.pointsCost !== null && !isExpired(r) && (
                confirming === r.id ? (
                  <div role="group" aria-label={`Retirar ${r.title}`} className="mt-auto flex flex-col gap-3">
                    <p className="text-body-md text-lv-on-surface">No podrás volver a publicarla. Los cupones ya entregados siguen vigentes.</p>
                    <div className="flex flex-wrap justify-end gap-3">
                      <button type="button" autoFocus onClick={() => stopConfirming(`retirar-${r.id}`)} className={outlineButton}>Conservar</button>
                      <button type="button" disabled={saving} onClick={() => withdraw(r)} className={dangerButton}>Sí, retirar</button>
                    </div>
                  </div>
                ) : (
                  <button id={`retirar-${r.id}`} type="button" onClick={() => setConfirming(r.id)} aria-label={`Retirar ${r.title}`} className={`mt-auto self-end ${outlineButton}`}>Retirar</button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
