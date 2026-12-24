"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon } from "../../../components/portal/icons";
import PageHeader from "../../../components/portal/PageHeader";
import { amberPill, card, field, fieldLabel, insetCard, outlineButton, page, primaryButton, sectionTitle } from "../../../components/portal/styles";
import { ApiError, apiFetch, RETAILER_TOKEN_KEY } from "../../../lib/api";
import CodeScanner from "./CodeScanner";

interface Coupon {
  title: string;
  description: string;
  value: string;
  store: string | null;
}

type Step =
  | { name: "edit"; error?: string }
  | { name: "review"; code: string; coupon: Coupon; error?: string; retrying?: boolean }
  | { name: "done"; coupon: Coupon };

/** Lo que se escribió o leyó, sin espacios ni guiones. */
const clean = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

const NO_ANSWER = "No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.";
const send = <T,>(action: "check" | "redeem", code: string, outcomeUnknown = false) =>
  apiFetch<T>(`/retailer/coupons/${action}`, RETAILER_TOKEN_KEY, {
    method: "POST",
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(20000),
    outcomeUnknown,
  });
/** El servidor respondió que no: el cupón no se usó con esta petición. */
const refusal = (error: unknown) => (error instanceof ApiError && error.status < 500 ? error : null);

export default function ValidarCuponPage() {
  const [code, setCode] = useState("");
  const [step, setStep] = useState<Step>({ name: "edit" });
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step.name);

  // Al cambiar de paso el botón que se pulsó desaparece: el foco pasa al contenido nuevo.
  useEffect(() => {
    if (previous.current === step.name) return;
    previous.current = step.name;
    (step.name === "edit" ? input : heading).current?.focus();
  }, [step.name]);

  async function check(typed: string) {
    if (busy) return;
    setScanning(false);
    const value = clean(typed);
    if (!value) return setStep({ name: "edit", error: "Escribe el código que muestra el socio." });
    setBusy(true);
    setStep({ name: "edit" });
    try {
      const { coupon } = await send<{ coupon: Coupon }>("check", value);
      setStep({ name: "review", code: value, coupon });
    } catch (error) {
      setStep({ name: "edit", error: refusal(error)?.message ?? NO_ANSWER });
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    if (busy || step.name !== "review") return;
    const { coupon, retrying } = step;
    setBusy(true);
    try {
      await send("redeem", step.code, retrying);
      setStep({ name: "done", coupon });
    } catch (error) {
      const refused = refusal(error);
      if (!refused) {
        setStep({ ...step, retrying: true, error: "No pudimos confirmar si el cupón se usó. Vuelve a intentarlo: no se usará dos veces." });
      } else if (retrying && refused.status === 429) {
        setStep({ ...step, error: refused.message });
      } else {
        // El intento anterior pudo haberse aplicado aunque no llegara la respuesta.
        const same = retrying && refused.code === "COUPON_USED";
        setStep({ name: "edit", error: `${refused.message}${same ? " Si fue hace un momento, es el que acabas de confirmar." : ""}` });
      }
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setCode("");
    setStep({ name: "edit" });
  }

  return (
    <div className={page}>
      <PageHeader title="Validar cupón" description="El socio muestra el QR o el código de su cupón. Cada código vale una sola vez." />
      <div className="grid max-w-3xl gap-6" aria-busy={busy}>
        {step.name === "edit" && (
          <form onSubmit={(e) => { e.preventDefault(); void check(code); }} noValidate autoComplete="off" className={`flex flex-col gap-5 p-6 ${card}`}>
            <h2 className={sectionTitle}>Lee el código</h2>
            {scanning ? (
              <CodeScanner
                onClose={() => { setScanning(false); input.current?.focus(); }}
                onCode={(value) => { setCode(value); void check(value); }}
              />
            ) : (
              <button type="button" disabled={busy} onClick={() => { setStep({ name: "edit" }); setScanning(true); }} className={`self-start ${outlineButton}`}>Escanear con la cámara</button>
            )}
            <label className={`flex flex-col gap-2 ${fieldLabel}`}>
              Código del cupón
              <input ref={input} className={`${field} max-w-xs font-mono uppercase`} placeholder="K7M4Q9" maxLength={40} autoCapitalize="characters" spellCheck={false}
                readOnly={busy} value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
            {step.error && <p role="alert" className="text-body-md text-lv-error">{step.error}</p>}
            <button type="submit" disabled={busy} className={`self-start ${primaryButton}`}>{busy ? "Revisando…" : "Revisar cupón"}</button>
          </form>
        )}

        {step.name !== "edit" && (
          <section aria-labelledby="cupon" className={`flex flex-col gap-5 p-6 ${step.name === "done" ? "rounded-lv-lg border border-lv-primary bg-lv-surface-variant" : card}`}>
            <div className="flex items-center gap-3">
              {step.name === "done" && (
                <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-full bg-lv-primary text-lv-on-primary">
                  <CheckIcon className="h-6 w-6" />
                </span>
              )}
              <h2 id="cupon" ref={heading} tabIndex={-1} className={`outline-none ${sectionTitle}`}>{step.name === "done" ? "Cupón usado" : "Cupón válido"}</h2>
            </div>
            <div className={`flex flex-col items-start gap-2 p-4 ${insetCard}`}>
              {step.coupon.value && <span className={amberPill}>{step.coupon.value}</span>}
              <p className="text-title-md text-lv-on-surface">{step.coupon.title}</p>
              <p className="text-body-md text-lv-on-surface-variant">{step.coupon.description}</p>
              <p className="text-body-md text-lv-on-surface-variant">{step.coupon.store ? `Solo en ${step.coupon.store}` : "Vale en toda la plaza"}</p>
            </div>
            {step.name === "review" ? (
              <>
                <p className="text-body-md text-lv-on-surface">Confirma cuando vayas a dar el beneficio. El cupón quedará usado y no se puede deshacer.</p>
                {step.error && <p role="alert" className="text-body-md text-lv-error">{step.error}</p>}
                <div className="flex flex-wrap gap-3">
                  <button type="button" disabled={busy} onClick={redeem} className={primaryButton}>{busy ? "Confirmando…" : step.retrying ? "Reintentar" : "Usar cupón"}</button>
                  <button type="button" disabled={busy} onClick={restart} className={outlineButton}>Cancelar</button>
                </div>
              </>
            ) : (
              <>
                <p role="status" className="text-body-lg text-lv-on-surface">Ya puedes dar el beneficio al socio.</p>
                <button type="button" onClick={restart} className={`self-start ${primaryButton}`}>Validar otro cupón</button>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
