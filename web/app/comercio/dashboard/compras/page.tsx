"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckIcon } from "../../../components/portal/icons";
import PageHeader from "../../../components/portal/PageHeader";
import { card, field, fieldLabel, insetCard, outlineButton, page, primaryButton, sectionTitle, textLink } from "../../../components/portal/styles";
import { ApiError, apiFetch, getToken, RETAILER_TOKEN_KEY } from "../../../lib/api";
import { tierName } from "../../../lib/theme";

interface AwardResult {
  member: { name: string; memberCode: string; tier: string };
  pointsEarned: number;
  totalPoints: number;
  tier: string;
}

interface Purchase {
  memberCode: string;
  amountSpent: number;
  storeName: string;
  ticketReference?: string;
  // One key per submit attempt; retries of that attempt reuse it so the server
  // never credits the same purchase twice.
  idempotencyKey: string;
}

function newIdempotencyKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID needs a secure context; fall back for plain-HTTP local networks.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

type Checkout =
  | { step: "edit"; error?: string }
  | { step: "login"; checkAward?: boolean }
  | { step: "review"; purchase: Purchase; estimated: number }
  | { step: "rejected"; purchase: Purchase; reason: "duplicate" | "balance" | "key" }
  | { step: "rejected"; purchase: Purchase; reason: "limit"; message: string }
  // error: why the last retry failed; the purchase and its idempotencyKey are kept.
  | { step: "uncertain"; purchase: Purchase; error?: string }
  | { step: "success"; purchase: Purchase; result: AwardResult };

const MAX_AMOUNT = 100000;
const pesos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

export default function RegistrarCompraPage() {
  const [memberCode, setMemberCode] = useState("");
  const [amount, setAmount] = useState("");
  const [ticketReference, setTicketReference] = useState("");
  const [checkout, setCheckout] = useState<Checkout>({ step: "edit" });
  const [busy, setBusy] = useState(false);
  const pending = useRef<"review" | "award" | null>(null);
  const session = useRef<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const loginRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const previousStep = useRef(checkout.step);

  // Al cambiar de paso, el foco pasa al contenido nuevo: el botón que se pulsó ya no está en pantalla.
  useEffect(() => {
    if (previousStep.current === checkout.step) return;
    previousStep.current = checkout.step;
    (checkout.step === "edit" ? codeRef : checkout.step === "login" ? loginRef : titleRef).current?.focus();
  }, [checkout.step]);

  const endSession = useCallback((checkAward: boolean) => {
    session.current = null;
    setMemberCode("");
    setAmount("");
    setTicketReference("");
    setBusy(false);
    setCheckout({ step: "login", checkAward });
  }, []);

  const sameSession = useCallback(() => {
    if (!session.current) return false;
    if (session.current === getToken(RETAILER_TOKEN_KEY)) return true;
    endSession(pending.current === "award");
    return false;
  }, [endSession]);

  useEffect(() => {
    session.current = getToken(RETAILER_TOKEN_KEY);
    function onStorage(event: StorageEvent) {
      if (event.storageArea !== localStorage || !session.current) return;
      if (event.key === null || (event.key === RETAILER_TOKEN_KEY && event.newValue !== session.current)) {
        endSession(pending.current === "award");
      }
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", sameSession);
    window.addEventListener("focus", sameSession);
    document.addEventListener("visibilitychange", sameSession);
    return () => {
      session.current = null;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", sameSession);
      window.removeEventListener("focus", sameSession);
      document.removeEventListener("visibilitychange", sameSession);
    };
  }, [endSession, sameSession]);

  function reset() {
    setMemberCode("");
    setAmount("");
    setTicketReference("");
    setCheckout({ step: "edit" });
  }

  async function review(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current || checkout.step !== "edit" || !sameSession()) return;
    const code = memberCode.trim().toUpperCase();
    const reference = ticketReference.trim();
    const value = amount.trim().replace(",", ".");
    const amountSpent = Number(value);
    if (!code) {
      setCheckout({ step: "edit", error: "Ingresa el código que aparece junto al QR del socio." });
      return;
    }
    if (reference.length > 64) {
      setCheckout({ step: "edit", error: "El folio debe tener como máximo 64 caracteres." });
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(value) || amountSpent <= 0 || amountSpent > MAX_AMOUNT) {
      setCheckout({ step: "edit", error: `Ingresa entre $0.01 y ${pesos.format(MAX_AMOUNT)}, sin separar los miles y con máximo dos decimales.` });
      return;
    }

    pending.current = "review";
    setBusy(true);
    setCheckout({ step: "edit" });
    try {
      // A deactivated store's session is refused (STORE_INACTIVE): apiFetch closes it and the
      // sign-in page shows the reason, so sameSession() is false below.
      const { store } = await apiFetch<{ store: { name: string; pointsPerUnit: number } }>(
        "/retailer/me", RETAILER_TOKEN_KEY, { cache: "no-store", signal: AbortSignal.timeout(30000) }
      );
      if (!sameSession()) return;
      const estimated = Math.round(amountSpent * store.pointsPerUnit);
      if (estimated < 1) {
        setCheckout({ step: "edit", error: "El monto de esta compra no alcanza para generar puntos en tu tienda." });
        return;
      }
      setCheckout({
        step: "review",
        purchase: {
          memberCode: code, amountSpent, storeName: store.name, ticketReference: reference || undefined,
          idempotencyKey: newIdempotencyKey(),
        },
        estimated,
      });
    } catch (err) {
      if (!sameSession()) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        endSession(false);
      } else {
        setCheckout({ step: "edit", error: "No pudimos consultar la tasa de tu tienda. Revisa tu conexión y vuelve a intentarlo." });
      }
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  async function confirmPurchase() {
    if (pending.current || (checkout.step !== "review" && checkout.step !== "uncertain") || !sameSession()) return;
    const { purchase } = checkout;
    // The first attempt may have landed: only a definitive answer may drop this purchase and its key.
    const retrying = checkout.step === "uncertain";
    pending.current = "award";
    setBusy(true);
    try {
      const result = await apiFetch<AwardResult>("/retailer/points/award", RETAILER_TOKEN_KEY, {
        method: "POST",
        headers: { "Idempotency-Key": purchase.idempotencyKey },
        body: JSON.stringify({
          memberCode: purchase.memberCode,
          amountSpent: purchase.amountSpent,
          ticketReference: purchase.ticketReference,
        }),
        signal: AbortSignal.timeout(60000),
        outcomeUnknown: retrying,
      });
      if (sameSession()) setCheckout({ step: "success", purchase, result });
    } catch (err) {
      if (!sameSession()) return;
      const status = err instanceof ApiError ? err.status : null;
      const message = err instanceof ApiError ? err.message : "";
      // Los casos se distinguen por `code` (estable), no por el texto del mensaje.
      const code = err instanceof ApiError ? err.code : undefined;
      if (status === 409 && code === "IDEMPOTENCY_MISMATCH") {
        setCheckout({ step: "rejected", purchase, reason: "key" });
      } else if (status === 409 && code === "DAILY_LIMIT") {
        // Definitive: a retry of an attempt that already landed is replayed before any limit check.
        setCheckout({ step: "rejected", purchase, reason: "limit", message });
      } else if (retrying && status !== 401 && status !== 403) {
        // Member not found, rate limit or network: none of them says whether the first attempt
        // was credited. Stay here so a retry reuses the same key. (A deactivated store closes
        // the session in apiFetch, which asks to verify the purchase on the next sign-in.)
        setCheckout({
          step: "uncertain",
          purchase,
          error: status === 429
            ? "Hay demasiadas solicitudes. Espera un momento y vuelve a reintentar."
            : "El reintento no se pudo completar. Vuelve a intentarlo en unos momentos.",
        });
      } else if (status === 401 || status === 403) {
        endSession(retrying);
      } else if (status === 409 && code === "TICKET_DUPLICATE") {
        setCheckout({ step: "rejected", purchase, reason: "duplicate" });
      } else if (status === 409 && code === "BALANCE_LIMIT") {
        setCheckout({ step: "rejected", purchase, reason: "balance" });
      } else if (status === 404) {
        setCheckout({ step: "edit", error: "No encontramos al socio. Verifica el código con el cliente." });
      } else if (status === 400) {
        setCheckout({ step: "edit", error: "Verifica el código y que el monto alcance para generar puntos." });
      } else if (status === 429) {
        setCheckout({ step: "edit", error: "Hay demasiadas solicitudes. Espera un momento antes de continuar." });
      } else {
        // A lost response can follow a successful award. Never retry the POST automatically.
        setCheckout({ step: "uncertain", purchase });
      }
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  // En celular, al revisar el ticket se muestra solo la confirmación.
  const reviewing = checkout.step === "review";
  const editing = checkout.step === "edit" || reviewing;

  return (
    <div className={page}>
      <PageHeader title="Registrar compra" />
      <div className={`grid items-start gap-6 ${editing ? "lg:grid-cols-[1.4fr_1fr]" : "max-w-3xl"}`} aria-live="polite" aria-busy={busy}>
        {editing && (
          <form onSubmit={review} autoComplete="off" className={`flex-col gap-5 p-6 ${card} ${reviewing ? "hidden lg:flex" : "flex"}`}>
            <div className="flex flex-col gap-1">
              <h2 className={sectionTitle}>1. Datos del ticket</h2>
              <p className="text-body-md text-lv-on-surface-variant">
                Pide al cliente el código que aparece junto a su QR. Podrás revisar el ticket antes de acreditar los puntos.
              </p>
            </div>
            <fieldset disabled={busy || reviewing} className="flex flex-col gap-5">
              <label className={fieldLabel}>
                Código de socio
                <input ref={codeRef} className={`${field} font-mono`} placeholder="EV-1234-ABC" required autoCapitalize="characters"
                  spellCheck={false} value={memberCode} onChange={(e) => setMemberCode(e.target.value)} />
              </label>
              <label className={fieldLabel}>
                Monto del ticket (MXN)
                <input className={field} placeholder="150.00" required inputMode="decimal"
                  value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label className={fieldLabel}>
                Folio del ticket (opcional)
                <input className={`${field} font-mono`} placeholder="Ej. CAJA1-005127" spellCheck={false}
                  value={ticketReference} onChange={(e) => setTicketReference(e.target.value)} />
                <span className="mt-2 block text-body-md font-normal text-lv-on-surface-variant">
                  Usa el folio único de tu tienda para evitar acreditar la misma compra dos veces. Máximo 64 caracteres.
                </span>
              </label>
            </fieldset>
            {checkout.step === "edit" && checkout.error && <p role="alert" className="text-body-md text-lv-error">{checkout.error}</p>}
            {!reviewing && (
              <button type="submit" disabled={busy} className={`self-start ${primaryButton}`}>
                {busy ? "Consultando tienda…" : "Revisar compra"}
              </button>
            )}
          </form>
        )}

        {checkout.step === "edit" && (
          <section aria-label="Confirmación" className={`hidden flex-col gap-2 p-6 lg:flex ${insetCard}`}>
            <p className={sectionTitle}>2. Confirmación</p>
            <p className="text-body-md text-lv-on-surface-variant">Aquí verás el resumen del ticket y los puntos estimados antes de acreditarlos.</p>
          </section>
        )}

        {checkout.step === "login" && (
          <div ref={loginRef} tabIndex={-1} role="alert" className={`flex flex-col items-start gap-2 p-6 text-body-lg outline-none ${card}`}>
            <p>La sesión cambió o ya no es válida. Vuelve a ingresar con tu cuenta de comercio.</p>
            {checkout.checkAward && (
              <p>La compra pudo haberse registrado. Verifica los movimientos y evita duplicar el registro.</p>
            )}
            <Link href="/comercio" className={textLink}>Iniciar sesión</Link>
          </div>
        )}

        {"purchase" in checkout && (
          <section
            aria-labelledby="ticket"
            className={`flex flex-col gap-5 p-6 ${checkout.step === "success" ? "rounded-lv-lg border border-lv-primary bg-lv-surface-variant" : card}`}
          >
            <div className="flex items-center gap-3">
              {checkout.step === "success" && (
                <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-full bg-lv-primary text-lv-on-primary">
                  <CheckIcon className="h-6 w-6" />
                </span>
              )}
              <div>
                <h2 id="ticket" ref={titleRef} tabIndex={-1} className={`outline-none ${sectionTitle}`}>
                  {checkout.step === "review" ? "2. Confirma los datos del ticket" :
                    checkout.step === "rejected" ? "No se acreditaron puntos" :
                    checkout.step === "success" ? "Compra registrada" : "Registro sin confirmar"}
                </h2>
                <p className="text-body-md text-lv-on-surface-variant">{checkout.purchase.storeName}</p>
              </div>
            </div>
            <dl className={`grid gap-3 p-4 text-body-md ${insetCard}`}>
              <Row label="Socio">
                {checkout.step === "success"
                  ? `${checkout.result.member.name} · ${checkout.result.member.memberCode}`
                  : checkout.purchase.memberCode}
              </Row>
              <Row label="Monto del ticket">{pesos.format(checkout.purchase.amountSpent)} MXN</Row>
              <Row label="Folio del ticket">{checkout.purchase.ticketReference ?? "Sin folio"}</Row>
            </dl>
            {checkout.step === "review" && (
              <>
                <div>
                  <p className="font-display text-headline-md text-lv-primary">+{checkout.estimated.toLocaleString("es-MX")} pts estimados</p>
                  <p className="mt-1 text-body-md text-lv-on-surface-variant">Los puntos se calculan con la tasa vigente al confirmar.</p>
                </div>
                <div className="flex flex-col gap-3">
                  <button type="button" disabled={busy} onClick={confirmPurchase} className={primaryButton}>
                    {busy ? "Registrando…" : "Confirmar y acreditar puntos"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setCheckout({ step: "edit" })} className={outlineButton}>
                    Corregir datos
                  </button>
                </div>
              </>
            )}
            {checkout.step === "rejected" && (
              <p role="alert" className={notice}>
                {checkout.reason === "limit"
                  ? checkout.message
                  : checkout.reason === "duplicate"
                  ? "Ticket ya registrado. Este folio ya se usó en tu tienda. No registres el mismo ticket con otro folio."
                  : checkout.reason === "key"
                    ? "Este registro coincide con otra compra ya guardada y no se acreditaron puntos con él. Revisa los movimientos del socio antes de registrar la compra de nuevo."
                    : "El saldo excedería el límite permitido. Consulta a la administración de la plaza."}
              </p>
            )}
            {checkout.step === "uncertain" && (
              <p role="alert" className={notice}>
                {checkout.purchase.ticketReference
                  ? "No pudimos confirmar el registro. Pide al cliente que revise sus movimientos y evita duplicar el ticket."
                  : "No pudimos confirmar el registro. Puedes reintentar: si la compra ya se registró, no se acreditará dos veces."}
              </p>
            )}
            {checkout.step === "uncertain" && checkout.error && (
              <p role="alert" className="text-body-md text-lv-error">{checkout.error}</p>
            )}
            {checkout.step === "success" && (
              <div role="status">
                <p className="font-display text-headline-md text-lv-primary">+{checkout.result.pointsEarned.toLocaleString("es-MX")} pts acreditados</p>
                <p className="mt-1 text-body-md text-lv-on-surface-variant">
                  Saldo total {checkout.result.totalPoints.toLocaleString("es-MX")} pts · Nivel {tierName(checkout.result.tier)}
                </p>
              </div>
            )}
            {checkout.step !== "review" && (
              <div className="flex flex-wrap gap-3">
                {/* Retrying reuses this attempt's Idempotency-Key. With a folio, a retry after a
                    lost success would read as "Ticket ya registrado", so it is not offered. */}
                {checkout.step === "uncertain" && !checkout.purchase.ticketReference && (
                  <button type="button" disabled={busy} onClick={confirmPurchase} className={primaryButton}>
                    {busy ? "Reintentando…" : "Reintentar registro"}
                  </button>
                )}
                <button type="button" onClick={reset} disabled={busy} className={checkout.step === "uncertain" ? outlineButton : primaryButton}>
                  Nueva compra
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

const notice = "rounded-lv-md bg-lv-secondary-container p-4 text-body-md text-lv-on-secondary-container";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
      <dt className="text-lv-on-surface-variant">{label}</dt>
      <dd className="font-mono text-mono-md text-lv-on-surface wrap-anywhere">{children}</dd>
    </div>
  );
}
