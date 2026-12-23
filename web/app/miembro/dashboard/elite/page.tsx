"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { apiFetch, MEMBER_TOKEN_KEY } from "../../../lib/api";
import { LoadingState } from "../../../lib/resource";

type Provider = "mercadopago" | "stripe";

interface SubscriptionData {
  status: "NONE" | "ACTIVE" | "CANCELED" | "PAST_DUE";
  isElite: boolean;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  canResume: boolean;
  provider: Provider | null;
  pendingCheckout: { provider: Provider; url: string } | null;
  /** Total mensual que se cobra, con IVA incluido. */
  priceMxn: number;
  /** Precio antes de IVA (solo para el desglose). */
  priceBaseMxn?: number;
  providers: Record<Provider, boolean>;
  defaultProvider: Provider;
}

const PROVIDER_LABEL: Record<Provider, string> = {
  mercadopago: "Mercado Pago (tarjeta o saldo)",
  stripe: "Tarjeta de crédito o débito",
};
const SUBSCRIBE_LABEL: Record<Provider, string> = {
  mercadopago: "Suscribirme con Mercado Pago",
  stripe: "Suscribirme con tarjeta",
};
const PENDING_LABEL: Record<Provider, string> = { mercadopago: "Mercado Pago", stripe: "tarjeta" };

// Mismos textos que la app móvil (mobile/src/screens/ProfileScreen.tsx).
const CANCEL_CONFIRM =
  "¿Cancelar tu suscripción Loyvanta Elite?\n\nYa no se te volverá a cobrar. Conservas Elite y el doble de puntos hasta el fin del periodo que ya pagaste.";
const CANCEL_CONFIRM_MP =
  "Con Mercado Pago la cancelación es definitiva: no podrás reanudarla, pero podrás suscribirte de nuevo cuando termine el periodo.";

const formatMxn = (pesos: number) =>
  pesos.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-MX", { day: "2-digit", month: "long", year: "numeric" });

// Solo lo que el producto hace hoy.
const BENEFITS = [
  "El doble de puntos en cada compra registrada en locales participantes",
  "Lo conservas hasta el fin del periodo pagado aunque canceles",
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
  const [choice, setChoice] = useState<Provider | null>(null);
  // «Elegir otra forma de pago» con un pago pendiente: el siguiente checkout lo reemplaza.
  const [replacing, setReplacing] = useState(false);

  function retry() {
    setLoadFailed(false);
    load();
  }

  function load() {
    apiFetch<SubscriptionData>("/member/elite", MEMBER_TOKEN_KEY)
      .then(setSub)
      .catch(() => setLoadFailed(true));
  }

  useEffect(() => {
    const sessionId = params.get("session_id");
    if (params.get("success") && sessionId) {
      apiFetch<{ status: string; isElite: boolean }>(
        `/member/elite/confirm?session_id=${encodeURIComponent(sessionId)}`,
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
    } else if (params.get("provider") === "mercadopago") {
      // De regreso de Mercado Pago: la API vuelve a consultar el pago al cargar el estado.
      Promise.resolve().then(() =>
        setBanner("Estamos confirmando tu pago con Mercado Pago. Si aún no aparece activo, actualiza en unos minutos.")
      );
      load();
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

  const available = sub ? (["mercadopago", "stripe"] as Provider[]).filter((p) => sub.providers[p]) : [];
  const selected: Provider | null =
    choice && available.includes(choice) ? choice : available.includes(sub?.defaultProvider ?? "mercadopago") ? sub?.defaultProvider ?? null : available[0] ?? null;

  async function subscribe() {
    if (!selected) return;
    setError(null);
    setLoading(true);
    try {
      const { url } = await apiFetch<{ url: string }>("/member/elite/checkout", MEMBER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify(sub?.pendingCheckout ? { provider: selected, replacePending: true } : { provider: selected }),
      });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar el pago");
      setLoading(false);
      // Un pago pendiente o una suscripción ya activa se muestran con el estado actualizado.
      load();
    }
  }

  async function cancel() {
    const confirmed = window.confirm(CANCEL_CONFIRM + (sub?.provider === "mercadopago" ? `\n\n${CANCEL_CONFIRM_MP}` : ""));
    if (!confirmed) return;
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/member/elite/cancel", MEMBER_TOKEN_KEY, { method: "POST" });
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
      await apiFetch("/member/elite/resume", MEMBER_TOKEN_KEY, { method: "POST" });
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
      <p className="text-xs font-bold tracking-wide text-mp-gold-dark">★ SUSCRIPCIÓN MENSUAL</p>
      <h1 className="mt-1 text-3xl font-bold text-mp-navy">Loyvanta Elite</h1>
      <p className="mt-2 text-sm text-mp-navy/70">
        Gana el doble de puntos en cada compra registrada en locales participantes.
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
              <p className="flex flex-wrap items-baseline gap-x-2 text-4xl font-bold">
                ${formatMxn(sub.priceMxn)}
                <span className="whitespace-nowrap text-base font-medium text-white/80">MXN al mes, IVA incluido</span>
              </p>
              {typeof sub.priceBaseMxn === "number" && (
                <p className="mt-1 text-sm text-white/80">(${sub.priceBaseMxn.toLocaleString("es-MX")} + IVA)</p>
              )}
              <p className="mt-1 text-sm text-white/80">
                Se renueva cada mes. Si cancelas, conservas Elite hasta el fin del periodo pagado.
              </p>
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

          {!sub.isElite && available.length === 0 && (
            <p className="mt-6 rounded-lg bg-white/10 px-3 py-2 text-xs text-white/80">
              Los pagos aún no están disponibles en este entorno.
            </p>
          )}

          {!sub.isElite && sub.pendingCheckout && (
            <div className="mt-6 rounded-lg bg-white/10 px-4 py-4 text-sm text-white/90">
              <p>Tienes un pago con {PENDING_LABEL[sub.pendingCheckout.provider]} sin terminar.</p>
              {!replacing && (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <a
                    href={sub.pendingCheckout.url}
                    className="flex-1 rounded-lg bg-mp-gold py-2.5 text-center text-sm font-bold text-mp-navy hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-mp-navy"
                  >
                    Continuar pago
                  </a>
                  <button
                    type="button"
                    onClick={() => setReplacing(true)}
                    className="flex-1 rounded-lg border border-white/30 py-2.5 text-sm font-bold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-mp-navy"
                  >
                    Elegir otra forma de pago
                  </button>
                </div>
              )}
              {replacing && (
                <p className="mt-1 text-xs text-white/80">
                  Al continuar, cerramos el pago pendiente y abrimos uno nuevo con la forma de pago que elijas.
                </p>
              )}
            </div>
          )}

          {!sub.isElite && (!sub.pendingCheckout || replacing) && available.length > 1 && (
            <fieldset className="mt-6">
              <legend className="text-xs font-bold tracking-wide text-white/80">FORMA DE PAGO</legend>
              <div className="mt-2 space-y-2">
                {available.map((p) => (
                  <label
                    key={p}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 text-sm ${
                      selected === p ? "border-mp-gold bg-white/10" : "border-white/30"
                    }`}
                  >
                    <input
                      type="radio"
                      name="provider"
                      value={p}
                      checked={selected === p}
                      onChange={() => setChoice(p)}
                      className="accent-mp-gold"
                    />
                    <span className="font-semibold">{PROVIDER_LABEL[p]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {error && <p className="mt-4 text-xs font-semibold text-red-300">{error}</p>}

          {sub.isElite && sub.cancelAtPeriodEnd && !sub.canResume ? (
            <p className="mt-8 text-center text-xs text-white/70">
              Ya no se te cobrará. Cuando termine tu periodo podrás suscribirte de nuevo.
            </p>
          ) : sub.isElite && sub.cancelAtPeriodEnd ? (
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
              <p className="mt-2 text-center text-xs text-white/80">
                {sub.provider === "mercadopago"
                  ? "Al cancelar conservas Elite hasta el fin del periodo pagado. Con Mercado Pago la cancelación es definitiva; después podrás suscribirte de nuevo."
                  : "Al cancelar conservas Elite hasta el fin del periodo pagado y ya no se renueva."}
              </p>
            </>
          ) : sub.pendingCheckout && !replacing ? null : (
            <button
              onClick={subscribe}
              disabled={loading || !selected}
              className="mt-8 w-full rounded-lg bg-mp-gold py-3 text-sm font-bold text-mp-navy hover:opacity-90 disabled:opacity-40"
            >
              {loading
                ? "Redirigiendo a pago seguro..."
                : selected
                  ? SUBSCRIBE_LABEL[selected]
                  : "Suscribirme a Loyvanta Elite"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
