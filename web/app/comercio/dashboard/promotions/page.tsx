"use client";

import { useEffect, useState } from "react";
import { apiFetch, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";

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
          expiresAt: new Date(form.expiresAt).toISOString(),
        }),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo publicar la oferta.");
      return;
    }
    setForm(emptyForm);
    setShowForm(false);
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
    <div className="mx-auto max-w-5xl px-8 py-10">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold uppercase tracking-wide">Gestión de campañas</h1>
          <p className="mt-1 text-sm text-black/50">Crea y administra tus promociones de canje por puntos.</p>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="rounded-lg bg-black px-5 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-black/80"
        >
          {showForm ? "CANCELAR" : "+ NUEVA PROMOCIÓN"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={createPromotion} className="mt-6 grid gap-4 rounded-2xl bg-white p-6 shadow-sm sm:grid-cols-2">
          <Input label="Título de la oferta" value={form.title} onChange={(v) => setForm((f) => ({ ...f, title: v }))} required />
          <Input label="Costo en puntos" type="number" min="1" max="1000000" value={form.pointsCost} onChange={(v) => setForm((f) => ({ ...f, pointsCost: v }))} required />
          <div className="sm:col-span-2">
            <Input label="Descripción" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} required />
          </div>
          <Input label="Vigencia hasta" type="date" min={localToday()} value={form.expiresAt} onChange={(v) => setForm((f) => ({ ...f, expiresAt: v }))} required />
          <div className="self-end">
            <button type="submit" className="rounded-lg bg-black px-6 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-black/80">
              Publicar oferta
            </button>
          </div>
        </form>
      )}

      {actionError && <p role="alert" className="mt-4 text-xs font-semibold text-red-600">{actionError}</p>}

      <div className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
        {loading || loadFailed ? (
          <LoadingState resource={{ failed: !loading && loadFailed, reload: retry }} label="tus campañas" className="text-black" />
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold uppercase tracking-wide text-black/40">
                <th className="pb-2">Oferta</th>
                <th className="pb-2">Puntos</th>
                <th className="pb-2">Canjes</th>
                <th className="pb-2">Vigencia</th>
                <th className="pb-2">Estatus</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {promotions.map((p) => (
                <tr key={p.id} className="border-t border-black/5">
                  <td className="py-3">
                    <p className="font-semibold">{p.title}</p>
                    <p className="text-xs text-black/50">{p.description}</p>
                  </td>
                  <td className="py-3 text-black/70">{p.pointsCost}</td>
                  <td className="py-3 text-black/70">{p.redemptions}</td>
                  <td className="py-3 text-black/70">
                    {new Date(p.expiresAt).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" })}
                  </td>
                  <td className="py-3">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${p.active ? "bg-mp-gold/20 text-mp-gold-dark" : "bg-black/5 text-black/50"}`}>
                      {p.active ? "Activa" : "Pausada"}
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    <button onClick={() => toggleActive(p)} className="text-xs font-semibold text-mp-blue hover:underline">
                      {p.active ? "Pausar" : "Reactivar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  required,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  min?: string;
  max?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-black/50">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm outline-none focus:border-black"
      />
    </label>
  );
}
