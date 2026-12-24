"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { apiFetch, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";
import { card, field, fieldLabel, outlineButton, page, primaryButton, sectionTitle } from "../../../components/portal/styles";
import PageHeader from "../PageHeader";
import PromotionStatus from "../PromotionStatus";

interface Promotion {
  id: string;
  title: string;
  description: string;
  pointsCost: number;
  active: boolean;
  expiresAt: string;
  redemptions: number;
}

// The API accepts promotions that expire today or later.
function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const emptyForm = { title: "", description: "", pointsCost: "", expiresAt: "" };

export default function PromotionsPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);

  function closeForm() {
    // El formulario desaparece: el foco vuelve al botón que lo abre, ya montado.
    flushSync(() => setShowForm(false));
    newButton.current?.focus();
  }

  function load() {
    apiFetch<Promotion[]>("/retailer/promotions", RETAILER_TOKEN_KEY)
      .then((rows) => {
        setPromotions(rows);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }

  function retry() {
    setLoading(true);
    setLoadFailed(false);
    load();
  }

  useEffect(load, []);

  async function createPromotion(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    try {
      await apiFetch("/retailer/promotions", RETAILER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          pointsCost: Number(form.pointsCost),
          // Hasta el final del día elegido, en la hora de quien publica la oferta.
          expiresAt: new Date(`${form.expiresAt}T23:59:59`).toISOString(),
        }),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo publicar la oferta.");
      return;
    }
    setForm(emptyForm);
    closeForm();
    load();
  }

  async function toggleActive(promo: Promotion) {
    setActionError(null);
    try {
      await apiFetch(`/retailer/promotions/${promo.id}`, RETAILER_TOKEN_KEY, {
        method: "PATCH",
        body: JSON.stringify({ active: !promo.active }),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo actualizar la oferta.");
    }
    load();
  }

  return (
    <div className={page}>
      <PageHeader
        title="Promociones"
        description="Crea y administra tus promociones de canje por puntos."
        action={
          !showForm && (
            <button ref={newButton} type="button" onClick={() => setShowForm(true)} className={primaryButton}>
              Nueva promoción
            </button>
          )
        }
      />

      {showForm && (
        <form onSubmit={createPromotion} aria-labelledby="nueva-promocion" className={`grid gap-5 p-6 sm:grid-cols-2 lg:grid-cols-4 ${card}`}>
          <h2 id="nueva-promocion" className={`sm:col-span-2 lg:col-span-4 ${sectionTitle}`}>Nueva promoción</h2>
          <div className="sm:col-span-2">
            <Input label="Título de la oferta" value={form.title} onChange={(v) => setForm((f) => ({ ...f, title: v }))} required autoFocus />
          </div>
          <Input label="Costo en puntos" type="number" min="1" max="1000000" value={form.pointsCost} onChange={(v) => setForm((f) => ({ ...f, pointsCost: v }))} required />
          <Input label="Vigencia hasta" type="date" min={localToday()} value={form.expiresAt} onChange={(v) => setForm((f) => ({ ...f, expiresAt: v }))} required />
          <div className="sm:col-span-2 lg:col-span-4">
            <Input label="Descripción" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} required />
          </div>
          <div className="flex flex-wrap gap-3 sm:col-span-2 lg:col-span-4">
            <button type="submit" className={primaryButton}>Publicar oferta</button>
            <button type="button" onClick={closeForm} className={outlineButton}>Cancelar</button>
          </div>
        </form>
      )}

      {actionError && <p role="alert" className="text-body-md text-lv-error">{actionError}</p>}

      <div className={`overflow-hidden ${card}`}>
        {loading || loadFailed ? (
          <div className="p-6"><LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="tus promociones" /></div>
        ) : promotions.length === 0 ? (
          <p className="p-6 text-body-md text-lv-on-surface-variant">Aún no has creado promociones.</p>
        ) : (
          <table className="w-full text-left">
            <thead className="border-b border-lv-outline-variant bg-lv-surface-container-low text-label-md text-lv-on-surface-variant">
              <tr>
                <th scope="col" className="px-4 py-3 sm:px-6">Oferta</th>
                <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Puntos</th>
                <th scope="col" className="hidden px-4 py-3 text-right md:table-cell">Canjes</th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">Vigencia</th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">Estatus</th>
                <th scope="col" className="px-4 py-3 text-right sm:px-6">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lv-outline-variant">
              {promotions.map((p) => {
                const cost = p.pointsCost.toLocaleString("es-MX");
                const redemptions = p.redemptions.toLocaleString("es-MX");
                const until = new Date(p.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
                const status = <PromotionStatus promotion={p} />;
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-4 sm:px-6">
                      <p className="text-title-sm text-lv-on-surface wrap-anywhere">{p.title}</p>
                      <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">{p.description}</p>
                      {/* En celular los demás datos van debajo, para que la acción quepa en pantalla. */}
                      <div className="mt-2 flex flex-col items-start gap-2 text-body-sm text-lv-on-surface-variant md:hidden">
                        <span>{cost} pts · Canjes: {redemptions} · Hasta el {until}</span>
                        {status}
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-right font-mono text-mono-md md:table-cell">{cost}</td>
                    <td className="hidden px-4 py-4 text-right font-mono text-mono-md md:table-cell">{redemptions}</td>
                    <td className="hidden whitespace-nowrap px-4 py-4 text-body-md text-lv-on-surface-variant md:table-cell">{until}</td>
                    <td className="hidden px-4 py-4 md:table-cell">{status}</td>
                    <td className="px-4 py-4 text-right sm:px-6">
                      <button type="button" onClick={() => toggleActive(p)} aria-label={`${p.active ? "Pausar" : "Reactivar"} ${p.title}`} className={outlineButton}>
                        {p.active ? "Pausar" : "Reactivar"}
                      </button>
                    </td>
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

function Input({ label, value, onChange, type = "text", ...rest }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  min?: string;
  max?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className={`block ${fieldLabel}`}>
      {label}
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} className={field} {...rest} />
    </label>
  );
}
