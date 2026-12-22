"use client";

import { useId, useRef, useState } from "react";
import { ApiError, apiFetch, MEMBER_TOKEN_KEY } from "../../lib/api";
import { useWallet, type Reward, type WalletCoupon } from "./memberData";

type Result = { success: boolean; message: string };

interface Props {
  benefit: WalletCoupon | Reward;
  className: string;
  refreshList?: () => void;
}

export default function CouponAction({ benefit, className, refreshList }: Props) {
  const wallet = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const claim = "pointsCost" in benefit;
  const cost = claim ? `${benefit.pointsCost.toLocaleString("es-MX")} pts` : null;
  const expires = new Date(benefit.expiresAt);

  function close() {
    if (pending) return;
    dialog.current?.close();
    // Una respuesta perdida también puede implicar un canje aplicado en el servidor.
    if (result) {
      wallet.reload();
      refreshList?.();
      setResult(null);
    }
  }

  async function confirm() {
    if (pending || result) return;
    if (!wallet.isCurrentSession()) {
      window.location.reload();
      return;
    }
    setPending(true);
    try {
      const id = encodeURIComponent(benefit.id);
      if (claim) {
        const { points } = await apiFetch<{ points: number }>(`/wallet/rewards/${id}/claim`, MEMBER_TOKEN_KEY, {
          method: "POST",
          body: JSON.stringify({ pointsCost: benefit.pointsCost }),
          signal: AbortSignal.timeout(20000),
        });
        if (!wallet.isCurrentSession()) return;
        setResult({
          success: true,
          message: `Guardamos el cupón en tu billetera. Tu saldo es de ${points.toLocaleString("es-MX")} pts.`,
        });
      } else {
        const { redeemedAt } = await apiFetch<{ redeemedAt: string }>(`/coupons/${id}/redeem`, MEMBER_TOKEN_KEY, {
          method: "POST",
          signal: AbortSignal.timeout(20000),
        });
        if (!wallet.isCurrentSession()) return;
        setResult({
          success: true,
          message: `Cupón utilizado el ${new Date(redeemedAt).toLocaleString("es-MX")}. Muestra esta confirmación en caja.`,
        });
      }
    } catch (error) {
      if (!wallet.isCurrentSession()) return;
      let message = "No pudimos confirmar la operación. Revisa tu billetera antes de volver a intentarlo.";
      if (error instanceof ApiError && error.status < 500) {
        if (error.status === 401) message = "Tu sesión venció. Inicia sesión de nuevo.";
        else if (error.status === 403) message = "Esta sesión no permite canjear beneficios. Inicia sesión como miembro.";
        else if (error.status === 429) message = "Hay demasiadas solicitudes. Espera un momento y revisa tu billetera.";
        else if (claim && error.status === 409) message = "El saldo, el costo o la disponibilidad cambiaron. Actualiza tu billetera.";
        else if (claim && error.status === 404) message = "Esta recompensa venció o ya no está disponible.";
        else if (claim) message = "No se pudo obtener esta recompensa. Actualiza tu billetera.";
        else if (error.message === "Coupon has expired") message = "Este cupón ya venció.";
        else message = "Este cupón ya no está disponible.";
      }
      setResult({ success: false, message });
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
        {claim ? `Obtener por ${cost}` : "Usar cupón"}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(event) => { event.preventDefault(); close(); }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white p-6 text-left text-mp-navy shadow-xl backdrop:bg-mp-navy/60"
      >
        <h2 id={titleId} className="text-xl font-bold">{benefit.title}</h2>
        {benefit.store && <p className="mt-1 text-sm font-semibold">{benefit.store}</p>}
        {result ? (
          <>
            <p role={result.success ? "status" : "alert"} className={`mt-4 text-sm ${result.success ? "text-green-800" : "text-red-700"}`}>
              {result.message}
            </p>
            <button type="button" onClick={close} className="mt-5 w-full rounded-lg bg-mp-navy py-3 text-sm font-bold text-white">
              {result.success ? "Listo" : "Actualizar billetera"}
            </button>
          </>
        ) : (
          <>
            <p className="mt-3 text-sm">{benefit.description}</p>
            <p className="mt-1 text-xs text-mp-navy/70">Vence el {expires.toLocaleString("es-MX")}</p>
            <p className="mt-4 text-sm">
              {claim
                ? `Se descontarán ${cost} de tu saldo y tu nivel puede cambiar. Podrás usar el cupón después desde tu billetera.`
                : "Confirma solo cuando estés en caja. Al continuar, el cupón quedará usado y no podrás volver a utilizarlo."}
            </p>
            <div className="mt-5 flex gap-3">
              <button type="button" disabled={pending} onClick={close} className="rounded-lg px-3 py-3 text-sm font-semibold">
                Cancelar
              </button>
              <button type="button" disabled={pending} onClick={confirm} className="flex-1 rounded-lg bg-mp-navy px-3 py-3 text-sm font-bold text-white disabled:opacity-60">
                {pending ? "Procesando…" : claim ? `Confirmar por ${cost}` : "Confirmar uso"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
