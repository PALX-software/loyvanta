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
  | { step: "expired"; until: number }
  | { step: "used"; store: string | null }
  | { step: "error"; message: string; retry: boolean };

const POLL_MS = 3000;
/** El local pudo leerlo justo al vencer; después ya no tiene caso preguntar. */
const POLL_AFTER_MS = 60_000;
const status = (path: string) =>
  apiFetch<{ status: string; store: string | null }>(path, MEMBER_TOKEN_KEY, { signal: AbortSignal.timeout(10000) });
const clock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Muestra el código de un solo uso de un cupón. Lo gasta el local al leerlo, no el socio. */
export default function CouponCode({ coupon, className, refreshList }: { coupon: WalletCoupon; className: string; refreshList?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const last = useRef<State>({ step: "loading" });
  const wallet = useWallet();
  const titleId = useId();
  const path = `/coupons/${encodeURIComponent(coupon.id)}`;

  // Se abre ya con su contenido, para que el foco y el título existan.
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);

  async function closed() {
    setOpen(false);
    const { current } = last;
    // El local pudo leerlo entre la última consulta y el cierre.
    const changed = current.step === "used" || (current.step === "error" && !current.retry)
      || await status(path).then((res) => res.status !== "ACTIVE", () => false);
    if (!changed || !wallet.isCurrentSession()) return;
    wallet.reload();
    refreshList?.();
  }

  return (
    <>
      <button type="button" className={className} onClick={() => { last.current = { step: "loading" }; setOpen(true); }}>Usar cupón</button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => void closed()}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lv-xl bg-lv-surface-container-lowest p-6 text-left text-lv-on-surface shadow-xl backdrop:bg-lv-primary-dark/60"
      >
        {open && <Content coupon={coupon} path={path} titleId={titleId} onState={(state) => { last.current = state; }} close={() => dialog.current?.close()} />}
      </dialog>
    </>
  );
}

function Content({ coupon, path, titleId, onState, close }: { coupon: WalletCoupon; path: string; titleId: string; onState: (state: State) => void; close: () => void }) {
  const wallet = useWallet();
  const [state, setState] = useState<State>({ step: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { onState(state); });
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
      if (Date.now() >= until) setState({ step: "expired", until });
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  // Se pregunta hasta que el local lo lee, también justo después de vencer.
  const pollUntil = state.step === "code" ? state.code.until + POLL_AFTER_MS : state.step === "expired" ? state.until + POLL_AFTER_MS : null;
  useEffect(() => {
    if (pollUntil === null) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || document.hidden) return;
      busy = true;
      // Al volver de otra pestaña se pregunta al menos una vez antes de parar.
      const final = Date.now() > pollUntil;
      try {
        const res = await status(path);
        if (final) clearInterval(timer);
        if (valid() && res.status === "REDEEMED") setState({ step: "used", store: res.store });
      } catch {
        // Sin conexión un momento: se vuelve a preguntar.
      } finally {
        busy = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pollUntil, path, valid]);

  function retry() {
    // El botón que se pulsó desaparece.
    heading.current?.focus();
    setState({ step: "loading" });
    void load();
  }

  const message = {
    loading: "Preparando tu código…",
    code: "Muéstralo en caja. El local lo lee y el cupón queda usado.",
    expired: "El código venció. Muestra otro cuando estés en caja: tu cupón no se gasta por eso.",
    used: `Cupón usado${state.step === "used" && state.store ? ` en ${state.store}` : ""}.`,
    error: "",
  }[state.step];

  return (
    <>
      <h2 id={titleId} ref={heading} tabIndex={-1} className="font-display text-headline-md outline-none">{coupon.title}</h2>
      <p className="mt-1 text-title-sm text-lv-on-surface-variant">{coupon.store ?? "Toda la plaza"}{coupon.value && ` · ${coupon.value}`}</p>

      <p role="status" className={`text-body-lg ${message ? "mt-5" : ""} ${state.step === "used" ? "text-lv-success" : ""}`}>{message}</p>
      {state.step === "code" && (
        <div className="mt-5 flex flex-col items-center gap-3 text-center">
          <div className="rounded-lv-lg border border-lv-outline-variant bg-white p-4">
            <QRCodeSVG role="img" value={state.code.value} size={184} title={`Código QR del cupón ${state.code.value}`} />
          </div>
          <p data-testid="coupon-code" className="font-mono text-headline-md tracking-[0.2em]">{state.code.value}</p>
          <p className="text-body-md tabular-nums text-lv-on-surface-variant">Vale una sola vez. Vence en {clock(state.code.until - now)}</p>
        </div>
      )}
      {state.step === "error" && <p role="alert" className="mt-5 text-body-lg text-lv-error">{state.message}</p>}

      <div className="mt-6 flex flex-wrap gap-3">
        {(state.step === "expired" || (state.step === "error" && state.retry)) && (
          <button type="button" onClick={retry} className={`flex-1 ${primaryButton}`}>
            {state.step === "expired" ? "Mostrar otro código" : "Reintentar"}
          </button>
        )}
        {state.step === "used" || (state.step === "error" && !state.retry)
          ? <button type="button" onClick={close} className={`flex-1 ${primaryButton}`}>{state.step === "used" ? "Listo" : "Actualizar billetera"}</button>
          : <button type="button" onClick={close} className={`flex-1 ${outlineButton}`}>Cerrar</button>}
      </div>
    </>
  );
}
