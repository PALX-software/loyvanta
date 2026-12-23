"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { apiFetch, MEMBER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";

interface SubscriptionData {
  status: "NONE" | "ACTIVE" | "CANCELED" | "PAST_DUE";
  isElite: boolean;
  renewsAt: string | null;
  cancelAtPeriodEnd?: boolean;
  priceMxn: number;
  configured: boolean;
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-MX", { day: "2-digit", month: "long", year: "numeric" });

const BENEFITS = [
  "2x puntos en todas tus compras, sin importar tu nivel",
  "Acceso a lounges y valet parking premium",
  "Personal Shopper ilimitado en tiendas seleccionadas",
  "Preventas y eventos exclusivos para miembros Elite",
];

// useSearchParams needs a Suspense boundary for the production build.
export default function ElitePage() {
  return (
    <Suspense fallback={null}>
      <EliteContent />
    </Suspense>
  );
}

function EliteContent() {
  const params = useSearchParams();
  const [sub, setSub] = useState<SubscriptionData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  function retry() {
    setLoadFailed(false);
    load();
  }

  function load() {
    apiFetch<SubscriptionData>("/subscription", MEMBER_TOKEN_KEY)
      .then(setSub)
      .catch(() => setLoadFailed(true));
  }

  useEffect(() => {
    const sessionId = params.get("session_id");
    if (params.get("success") && sessionId) {
      apiFetch<{ status: string; isElite: boolean }>(
        `/subscription/confirm?session_id=${encodeURIComponent(sessionId)}`,
        MEMBER_TOKEN_KEY
      )
        .then((result) => {
          setBanner(
            result.isElite
              ? "¡Bienvenido a Loyvanta Elite! Tu suscripción está activa."
              : "Pago recibido, esperando confirmación..."
          );
          load();
        })
        .catch(() => setBanner("No pudimos confirmar el pago automáticamente. Se sincronizará en unos segundos."));
    } else if (params.get("canceled")) {
      // Deferred so the banner isn't set synchronously inside the effect.
      Promise.resolve().then(() =>
        setBanner("Suscripción cancelada antes de completarse. Puedes intentarlo de nuevo cuando quieras.")
      );
      load();
    } else {
      load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function subscribe() {
    setError(null);
    setLoading(true);
    try {
      const { url } = await apiFetch<{ url: string }>("/subscription/checkout", MEMBER_TOKEN_KEY, { method: "POST" });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar el pago");
      setLoading(false);
    }
  }

  async function cancel() {
    const confirmed = window.confirm(
      "¿Cancelar tu suscripción Loyvanta Elite?\n\nYa no se te volverá a cobrar. Conservas los beneficios Elite (incluido el 2x en puntos) hasta el fin del periodo que ya pagaste."
    );
    if (!confirmed) return;
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/subscription/cancel", MEMBER_TOKEN_KEY, { method: "POST" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cancelar la suscripción");
    } finally {
      setLoading(false);
    }
  }

  async function resume() {
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/subscription/resume", MEMBER_TOKEN_KEY, { method: "POST" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo reanudar la suscripción");
    } finally {
      setLoading(false);
    }
  }

  if (!sub) {
    return <div className="p-10"><LoadingState resource={{ failed: loadFailed, reload: retry }} label="tu membresía" /></div>;
  }

  return (
    <div className="mx-auto max-w-2xl px-8 py-10">
      <p className="text-xs font-bold tracking-wide text-mp-gold-dark">★ MEMBRESÍA PREMIUM</p>
      <h1 className="mt-1 text-3xl font-bold text-mp-navy">Loyvanta Elite</h1>
      <p className="mt-2 text-sm text-mp-navy/60">
        Beneficios premium instantáneos, sin esperar a subir de nivel por puntos.
      </p>

      {banner && (
        <div className="mt-6 rounded-xl bg-mp-gold/15 px-4 py-3 text-sm font-semibold text-mp-gold-dark">{banner}</div>
      )}

      <div className="mt-8 overflow-hidden rounded-2xl bg-mp-navy text-white">
        <div className="p-8">
          {sub.isElite ? (
            <>
              <span className="rounded-full bg-mp-gold px-3 py-1 text-[10px] font-bold text-mp-navy">ACTIVA</span>
              <p className="mt-4 text-2xl font-bold">Eres miembro Elite</p>
              {sub.renewsAt && (
                <p className="mt-1 text-sm text-white/60">
                  {sub.cancelAtPeriodEnd
                    ? `Tu Elite sigue activo hasta el ${formatDate(sub.renewsAt)}. Después ya no se renovará.`
                    : `Se renueva el ${formatDate(sub.renewsAt)}`}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-4xl font-bold">
                ${sub.priceMxn.toLocaleString("es-MX")} <span className="text-base font-medium text-white/50">MXN / mes</span>
              </p>
              <p className="mt-1 text-sm text-white/60">Cancela cuando quieras.</p>
            </>
          )}

          <ul className="mt-6 space-y-2.5 text-sm">
            {BENEFITS.map((b) => (
              <li key={b} className="flex gap-2 text-white/85">
                <span className="text-mp-gold">✓</span>
                {b}
              </li>
            ))}
          </ul>

          {!sub.configured && !sub.isElite && (
            <p className="mt-6 rounded-lg bg-white/10 px-3 py-2 text-xs text-white/70">
              Los pagos aún no están configurados en este entorno (falta STRIPE_SECRET_KEY).
            </p>
          )}

          {error && <p className="mt-4 text-xs font-semibold text-red-300">{error}</p>}

          {sub.isElite && sub.cancelAtPeriodEnd ? (
            <button
              onClick={resume}
              disabled={loading}
              className="mt-8 w-full rounded-lg bg-mp-gold py-3 text-sm font-bold text-mp-navy hover:opacity-90 disabled:opacity-40"
            >
              {loading ? "Reanudando..." : "Reanudar Loyvanta Elite"}
            </button>
          ) : sub.isElite ? (
            <>
              <button
                onClick={cancel}
                disabled={loading}
                className="mt-8 w-full rounded-lg border border-white/20 py-3 text-sm font-bold hover:bg-white/10 disabled:opacity-60"
              >
                {loading ? "Cancelando..." : "Cancelar suscripción"}
              </button>
              <p className="mt-2 text-center text-xs text-white/50">
                Al cancelar conservas Elite hasta el fin del periodo pagado y ya no se renueva.
              </p>
            </>
          ) : (
            <button
              onClick={subscribe}
              disabled={loading || !sub.configured}
              className="mt-8 w-full rounded-lg bg-mp-gold py-3 text-sm font-bold text-mp-navy hover:opacity-90 disabled:opacity-40"
            >
              {loading ? "Redirigiendo a pago seguro..." : "Suscribirme a Loyvanta Elite"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
