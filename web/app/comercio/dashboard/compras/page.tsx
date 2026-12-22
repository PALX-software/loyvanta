"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ApiError, apiFetch, getToken, RETAILER_TOKEN_KEY } from "../../../lib/api";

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
}

type Checkout =
  | { step: "edit"; error?: string }
  | { step: "login" }
  | { step: "review"; purchase: Purchase; estimated: number }
  | { step: "uncertain"; purchase: Purchase }
  | { step: "success"; purchase: Purchase; result: AwardResult };

const MAX_AMOUNT = 100000;
const pesos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const primary = "rounded-lg bg-black px-6 py-3 text-sm font-bold text-white hover:bg-black/80 disabled:opacity-50";
const input = "mt-1.5 w-full rounded-lg border border-black/20 bg-white px-3 py-2 text-base focus:border-black";

export default function RegistrarCompraPage() {
  const [memberCode, setMemberCode] = useState("");
  const [amount, setAmount] = useState("");
  const [checkout, setCheckout] = useState<Checkout>({ step: "edit" });
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const reviewedSession = useRef<string | null>(null);

  function reset() {
    setMemberCode("");
    setAmount("");
    setCheckout({ step: "edit" });
  }

  async function review(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current || checkout.step !== "edit") return;
    const code = memberCode.trim().toUpperCase();
    const value = amount.trim().replace(",", ".");
    const amountSpent = Number(value);
    if (!code) {
      setCheckout({ step: "edit", error: "Ingresa el código que aparece junto al QR del miembro." });
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(value) || amountSpent <= 0 || amountSpent > MAX_AMOUNT) {
      setCheckout({ step: "edit", error: `Ingresa entre $0.01 y ${pesos.format(MAX_AMOUNT)}, sin separar los miles y con máximo dos decimales.` });
      return;
    }

    pending.current = true;
    setBusy(true);
    setCheckout({ step: "edit" });
    try {
      reviewedSession.current = getToken(RETAILER_TOKEN_KEY);
      const { store } = await apiFetch<{ store: { name: string; pointsPerUnit: number } }>(
        "/retailer/me", RETAILER_TOKEN_KEY, { cache: "no-store", signal: AbortSignal.timeout(30000) }
      );
      const estimated = Math.round(amountSpent * store.pointsPerUnit);
      if (estimated < 1) {
        setCheckout({ step: "edit", error: "El monto de esta compra no alcanza para generar puntos en tu tienda." });
        return;
      }
      setCheckout({ step: "review", purchase: { memberCode: code, amountSpent, storeName: store.name }, estimated });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setCheckout({ step: "login" });
      } else {
        setCheckout({ step: "edit", error: "No pudimos consultar la tasa de tu tienda. Revisa tu conexión y vuelve a intentarlo." });
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function confirmPurchase() {
    if (pending.current || checkout.step !== "review") return;
    if (!reviewedSession.current || reviewedSession.current !== getToken(RETAILER_TOKEN_KEY)) {
      setCheckout({ step: "login" });
      return;
    }
    const { purchase } = checkout;
    pending.current = true;
    setBusy(true);
    try {
      const result = await apiFetch<AwardResult>("/retailer/points/award", RETAILER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ memberCode: purchase.memberCode, amountSpent: purchase.amountSpent }),
        signal: AbortSignal.timeout(60000),
      });
      setCheckout({ step: "success", purchase, result });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : null;
      if (status === 401 || status === 403) {
        setCheckout({ step: "login" });
      } else if (status === 404) {
        setCheckout({ step: "edit", error: "No encontramos al miembro. Verifica el código con el cliente." });
      } else if (status === 400) {
        setCheckout({ step: "edit", error: "Verifica el código y que el monto alcance para generar puntos." });
      } else if (status === 429) {
        setCheckout({ step: "edit", error: "Hay demasiadas solicitudes. Espera un momento antes de continuar." });
      } else {
        // A lost response can follow a successful award. Never retry the POST automatically.
        setCheckout({ step: "uncertain", purchase });
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-8 sm:py-10">
      <h1 className="text-xl font-bold uppercase tracking-wide">Registrar compra</h1>
      <div className="mt-6 rounded-2xl bg-white p-5 shadow-sm sm:p-6" aria-live="polite" aria-busy={busy}>
        {checkout.step === "edit" && (
          <form onSubmit={review} autoComplete="off">
            <p className="text-sm text-black/70">
              Pide al cliente el código que aparece junto a su QR. Podrás revisar el ticket antes de acreditar los puntos.
            </p>
            <fieldset disabled={busy} className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold">
                Código de miembro
                <input className={input} placeholder="EV-1234-ABC" required autoCapitalize="characters"
                  spellCheck={false} value={memberCode} onChange={(e) => setMemberCode(e.target.value)} />
              </label>
              <label className="text-sm font-semibold">
                Monto del ticket (MXN)
                <input className={input} placeholder="150.00" required inputMode="decimal"
                  value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
            </fieldset>
            {checkout.error && <p role="alert" className="mt-4 text-sm font-semibold text-red-700">{checkout.error}</p>}
            <button type="submit" disabled={busy} className={`mt-5 ${primary}`}>
              {busy ? "Consultando tienda…" : "Revisar compra"}
            </button>
          </form>
        )}

        {checkout.step === "login" && (
          <div role="alert" className="text-sm">
            <p>La sesión cambió o ya no es válida. Vuelve a ingresar con tu cuenta de comercio.</p>
            <Link href="/comercio" className="mt-3 inline-block font-semibold underline">Iniciar sesión</Link>
          </div>
        )}

        {"purchase" in checkout && (
          <>
            <h2 className="text-lg font-bold">
              {checkout.step === "review" ? "Confirma los datos del ticket" :
                checkout.step === "success" ? "Compra registrada" : "Registro sin confirmar"}
            </h2>
            <p className="mt-1 text-sm text-black/70">{checkout.purchase.storeName}</p>
            <dl className="my-5 grid gap-3 border-y border-black/10 py-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-black/60">Miembro</dt>
                <dd className="wrap-anywhere font-semibold">
                  {checkout.step === "success"
                    ? `${checkout.result.member.name} · ${checkout.result.member.memberCode}`
                    : checkout.purchase.memberCode}
                </dd>
              </div>
              <div>
                <dt className="text-black/60">Monto del ticket</dt>
                <dd className="font-semibold">{pesos.format(checkout.purchase.amountSpent)} MXN</dd>
              </div>
            </dl>
            {checkout.step === "review" && (
              <>
                <p className="text-2xl font-black">+{checkout.estimated.toLocaleString("es-MX")} pts estimados</p>
                <p className="mt-1 text-sm text-black/70">Los puntos se calculan con la tasa vigente al confirmar.</p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button disabled={busy} onClick={() => setCheckout({ step: "edit" })}
                    className="rounded-lg border border-black/20 px-5 py-3 text-sm font-semibold disabled:opacity-50">
                    Corregir datos
                  </button>
                  <button disabled={busy} onClick={confirmPurchase} className={primary}>
                    {busy ? "Registrando…" : "Confirmar y acreditar puntos"}
                  </button>
                </div>
              </>
            )}
            {checkout.step === "uncertain" && (
              <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
                No pudimos confirmar el registro. Antes de volver a capturar este ticket, pide al cliente que revise
                sus movimientos para evitar duplicar los puntos.
              </p>
            )}
            {checkout.step === "success" && (
              <div role="status">
                <p className="text-2xl font-black">+{checkout.result.pointsEarned.toLocaleString("es-MX")} pts acreditados</p>
                <p className="mt-1 text-sm text-black/70">
                  Saldo total {checkout.result.totalPoints.toLocaleString("es-MX")} pts · Nivel {checkout.result.tier}
                </p>
              </div>
            )}
            {checkout.step !== "review" && (
              <button onClick={reset} className={`mt-5 ${primary}`}>Nueva compra</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
