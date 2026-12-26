"use client";

import { useId, useRef, useState } from "react";
import { outlineButton, primaryButton } from "../../components/portal/styles";
import { ApiError, apiFetch, MEMBER_TOKEN_KEY } from "../../lib/api";
import { useWallet, type Reward } from "./memberData";

type Result = { success: boolean; message: string };

interface Props {
  reward: Reward;
  className: string;
  refreshList?: () => void;
}

/** Cambia puntos por una recompensa, que queda como cupón en la billetera. */
export default function RewardClaim({ reward, className, refreshList }: Props) {
  const wallet = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const cost = `${reward.pointsCost.toLocaleString("es-MX")} pts`;
  const expires = new Date(reward.expiresAt);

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
      const id = encodeURIComponent(reward.id);
      const { points } = await apiFetch<{ points: number }>(`/wallet/rewards/${id}/claim`, MEMBER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ pointsCost: reward.pointsCost }),
        signal: AbortSignal.timeout(20000),
      });
      if (!wallet.isCurrentSession()) return;
      setResult({
        success: true,
        message: `Guardamos el cupón en tu billetera. Tu saldo es de ${points.toLocaleString("es-MX")} pts.`,
      });
    } catch (error) {
      if (!wallet.isCurrentSession()) return;
      let message = "No pudimos confirmar la operación. Revisa tu billetera antes de volver a intentarlo.";
      if (error instanceof ApiError && error.status < 500) {
        if (error.status === 401) message = "Tu sesión venció. Inicia sesión de nuevo.";
        else if (error.status === 403) message = "Esta sesión no permite canjear beneficios. Inicia sesión como socio.";
        else if (error.status === 429) message = "Hay demasiadas solicitudes. Espera un momento y revisa tu billetera.";
        else if (error.status === 409) message = "El saldo, el costo o la disponibilidad cambiaron. Actualiza tu billetera.";
        else if (error.status === 404) message = "Esta recompensa venció o ya no está disponible.";
        else message = "No se pudo obtener esta recompensa. Actualiza tu billetera.";
      }
      setResult({ success: false, message });
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
        Obtener por {cost}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(event) => { event.preventDefault(); close(); }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lv-xl bg-lv-surface-container-lowest p-6 text-left text-lv-on-surface shadow-xl backdrop:bg-lv-primary-dark/60"
      >
        <h2 id={titleId} className="font-display text-headline-md">{reward.title}</h2>
        {reward.store && <p className="mt-1 text-title-sm text-lv-on-surface-variant">{reward.store}</p>}
        {result ? (
          <>
            <p role={result.success ? "status" : "alert"} className={`mt-4 text-body-lg ${result.success ? "text-lv-success" : "text-lv-error"}`}>
              {result.message}
            </p>
            <button type="button" onClick={close} className={`mt-5 w-full ${primaryButton}`}>
              {result.success ? "Listo" : "Actualizar billetera"}
            </button>
          </>
        ) : (
          <>
            {reward.value && <p className="mt-3 text-title-md">{reward.value}</p>}
            <p className="mt-3 text-body-lg">{reward.description}</p>
            <p className="mt-1 text-body-md text-lv-on-surface-variant">Vence el {expires.toLocaleString("es-MX")}</p>
            <p className="mt-4 text-body-md">
              Se descontarán {cost} de tu saldo y tu nivel puede cambiar. Podrás usar el cupón después desde tu billetera.
            </p>
            <div className="mt-5 flex gap-3">
              <button type="button" disabled={pending} onClick={close} className={outlineButton}>
                Cancelar
              </button>
              <button type="button" disabled={pending} onClick={confirm} className={`flex-1 ${primaryButton}`}>
                {pending ? "Procesando…" : `Confirmar por ${cost}`}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
