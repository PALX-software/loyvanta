"use client";

import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { outlineButton, primaryButton } from "../../components/portal/styles";
import { ApiError, apiFetch, MEMBER_TOKEN_KEY } from "../../lib/api";
import { useWallet, type WalletCoupon } from "./memberData";

type Code = { value: string; until: number };
type State =
  | { step: "loading" }
  | { step: "code"; code: Code }
  | { step: "expired" }
  | { step: "used"; store: string | null }
  | { step: "error"; message: string; retry: boolean };

const POLL_MS = 3000;
const clock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Muestra el código de un solo uso de un cupón. Lo gasta el local al leerlo, no el socio. */
export default function CouponCode({ coupon, className, refreshList }: { coupon: WalletCoupon; className: string; refreshList?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();

  return (
    <>
      <button type="button" className={className} onClick={() => { setOpen(true); dialog.current?.showModal(); }}>Usar cupón</button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lv-xl bg-lv-surface-container-lowest p-6 text-left text-lv-on-surface shadow-xl backdrop:bg-lv-primary-dark/60"
      >
        {open && <Content coupon={coupon} titleId={titleId} refreshList={refreshList} close={() => dialog.current?.close()} />}
      </dialog>
    </>
  );
}

function Content({ coupon, titleId, close, refreshList }: { coupon: WalletCoupon; titleId: string; close: () => void; refreshList?: () => void }) {
  const wallet = useWallet();
  const [state, setState] = useState<State>({ step: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const path = `/coupons/${encodeURIComponent(coupon.id)}`;
  const isCurrentSession = useRef(wallet.isCurrentSession);
  useEffect(() => { isCurrentSession.current = wallet.isCurrentSession; });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const valid = useCallback(() => alive.current && isCurrentSession.current(), []);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ code: string; expiresInSeconds: number }>(`${path}/code`, MEMBER_TOKEN_KEY, {
        method: "POST",
        signal: AbortSignal.timeout(20000),
      });
      if (!valid()) return;
      setNow(Date.now());
      setState({ step: "code", code: { value: res.code, until: Date.now() + res.expiresInSeconds * 1000 } });
    } catch (error) {
      if (!valid()) return;
      const refused = error instanceof ApiError && (error.status === 400 || error.status === 404);
      setState({ step: "error", retry: !refused, message: refused ? error.message : "No pudimos mostrar el código. Revisa tu conexión e intenta de nuevo." });
    }
  }, [path, valid]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- el estado cambia al llegar la respuesta
  useEffect(() => { void load(); }, [load]);

  const until = state.step === "code" ? state.code.until : null;
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) setState({ step: "expired" });
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  // Se pregunta hasta que el local lo lee, también justo después de vencer.
  const waiting = state.step === "code" || state.step === "expired";
  useEffect(() => {
    if (!waiting) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await apiFetch<{ status: string; store: string | null }>(path, MEMBER_TOKEN_KEY, { signal: AbortSignal.timeout(10000) });
        if (valid() && res.status === "REDEEMED") setState({ step: "used", store: res.store });
      } catch {
        // Sin conexión un momento: se vuelve a preguntar.
      } finally {
        busy = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, path, valid]);

  function finish() {
    close();
    wallet.reload();
    refreshList?.();
  }

  return (
    <>
      <h2 id={titleId} className="font-display text-headline-md">{coupon.title}</h2>
      <p className="mt-1 text-title-sm text-lv-on-surface-variant">{coupon.store ?? "Toda la plaza"}{coupon.value && ` · ${coupon.value}`}</p>

      {state.step === "loading" && <p role="status" className="mt-6 text-body-lg">Preparando tu código…</p>}
      {state.step === "code" && (
        <div className="mt-5 flex flex-col items-center gap-3 text-center">
          <p className="text-body-lg">Muéstralo en caja. El local lo lee y el cupón queda usado.</p>
          <div className="rounded-lv-lg border border-lv-outline-variant bg-white p-4">
            <QRCodeSVG role="img" value={state.code.value} size={184} title={`Código QR del cupón ${state.code.value}`} />
          </div>
          <p data-testid="coupon-code" className="font-mono text-headline-md tracking-[0.2em]">{state.code.value}</p>
          <p className="text-body-md tabular-nums text-lv-on-surface-variant">Vale una sola vez. Vence en {clock(state.code.until - now)}</p>
        </div>
      )}
      {state.step === "expired" && <p role="status" className="mt-5 text-body-lg">El código venció. Tu cupón sigue disponible: muestra otro código cuando estés en caja.</p>}
      {state.step === "used" && <p role="status" className="mt-5 text-body-lg text-lv-success">Cupón usado{state.store ? ` en ${state.store}` : ""}.</p>}
      {state.step === "error" && <p role="alert" className="mt-5 text-body-lg text-lv-error">{state.message}</p>}

      <div className="mt-6 flex flex-wrap gap-3">
        {(state.step === "expired" || (state.step === "error" && state.retry)) && (
          <button type="button" onClick={() => { setState({ step: "loading" }); void load(); }} className={`flex-1 ${primaryButton}`}>
            {state.step === "expired" ? "Mostrar otro código" : "Reintentar"}
          </button>
        )}
        {state.step === "used" || (state.step === "error" && !state.retry)
          ? <button type="button" onClick={finish} className={`flex-1 ${primaryButton}`}>{state.step === "used" ? "Listo" : "Actualizar billetera"}</button>
          : <button type="button" onClick={close} className={`flex-1 ${outlineButton}`}>Cerrar</button>}
      </div>
    </>
  );
}
