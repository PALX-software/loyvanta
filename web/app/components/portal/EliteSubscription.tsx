"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, apiFetch } from "../../lib/api";
import { PLANS } from "../../lib/plans";
import { LoadingState, useApiResource } from "../../lib/resource";
import { tokenKey } from "../../lib/session";
import EliteInvoicing from "./EliteInvoicing";
import { CheckIcon } from "./icons";
import PageHeader from "./PageHeader";
import { amberPill, card, dangerButton, errorPill, filterButton, focusRing, greenPill, outlineButton, outlinePill, page, primaryButton, sectionTitle } from "./styles";
import TextField from "./TextField";

/* ---------- API: GET /retailer/elite y GET /admin/elite ---------- */

type Period = "MONTHLY" | "ANNUAL";
type Price = { base: number; total: number };

interface PlanPrice {
  id: string;
  name: string;
  monthly: Price;
  annual: Price;
}

interface Subscription {
  plan: string;
  planName: string;
  period: Period;
  total: number;
  status: "PENDING" | "ACTIVE" | "PAST_DUE" | "CANCELED";
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Terminó porque quien paga desconoció un cobro ante su banco. */
  endedByChargeback: boolean;
  /** Página de pago de Mercado Pago de una contratación sin terminar. */
  checkoutUrl: string | null;
}

interface EliteData {
  available: boolean;
  plans: PlanPrice[];
  payerEmail: string;
  /** Condiciones publicadas; null si todavía no hay (y entonces no se puede contratar). */
  terms: { version: string; url: string } | null;
  subscription: Subscription | null;
}

const pesos = (value: number) =>
  `$${value.toLocaleString("es-MX", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} MXN`;
const longDate = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
const perPeriod = (period: Period) => (period === "ANNUAL" ? "al año" : "al mes");

const UNCONFIRMED = "No pudimos confirmar la operación. Revisa el estado de tu plan antes de volver a intentarlo.";
const errorText = (error: unknown) => (error instanceof ApiError ? error.message : UNCONFIRMED);

/** La fecha pudo pasar sin que Mercado Pago confirme todavía la renovación. */
const isFuture = (iso: string | null) => iso !== null && Date.parse(iso) > Date.now();

type Props = { role: "retailer" | "admin"; description: string };

export default function EliteSubscription({ role, description }: Props) {
  const base = `/${role}/elite`;
  const resource = useApiResource<EliteData>(role, base);
  const { data } = resource;
  const [notice, setNotice] = useState<string | null>(null);
  const content = useRef<HTMLElement>(null);

  function refresh(message: string | null = null) {
    setNotice(message);
    resource.reload();
    // El botón que se pulsó desaparece al recargar: el foco pasa a la sección.
    content.current?.focus();
  }

  // Al volver con «Atrás» desde Mercado Pago el navegador puede restaurar la página anterior.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resource.reload(); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  });

  return (
    <div className={page}>
      <PageHeader title="Loyvanta Elite" description={description} />
      <section ref={content} tabIndex={-1} aria-label="Tu plan de Loyvanta Elite" className="flex flex-col gap-6 outline-none">
        <p role="status" className={notice ? `p-6 text-body-lg text-lv-on-surface ${card}` : "sr-only"}>{notice}</p>
        {data ? <Elite role={role} base={base} data={data} refresh={refresh} /> : <LoadingState resource={resource} label="tu plan" />}
      </section>
    </div>
  );
}

type Shared = { role: Props["role"]; base: string; refresh: (message?: string) => void };

function Elite({ role, base, data, refresh }: Shared & { data: EliteData }) {
  const { subscription, available } = data;
  const current = subscription && (subscription.status === "ACTIVE" || subscription.status === "PAST_DUE") ? subscription : null;
  const pending = subscription?.status === "PENDING" ? subscription : null;
  const [period, setPeriod] = useState<Period>((current ?? pending)?.period ?? "MONTHLY");
  const [plan, setPlan] = useState((current ?? pending)?.plan ?? data.plans[0].id);
  // Mientras se abre el pago no se puede cambiar lo que se va a pagar.
  const [paying, setPaying] = useState(false);
  const canSubscribe = available && subscription?.status !== "ACTIVE";
  const chosen = data.plans.find((p) => p.id === plan) ?? data.plans[0];

  return (
    <>
      {!available && !current && !pending && (
        <p className={`p-6 text-body-lg text-lv-on-surface ${card}`}>
          La contratación en línea todavía no está disponible. Desde este portal no se hace ningún cobro. Para contratar,{" "}
          <Link href="/#contacto" className={`rounded underline ${focusRing}`}>pide una cotización</Link>.
        </p>
      )}
      {subscription?.endedByChargeback && (
        <p className={`p-6 text-body-lg text-lv-on-surface ${card}`}>
          Tu {subscription.planName} terminó porque se desconoció un cobro ante el banco. No habrá más cobros de ese plan. Si fue un error, escríbenos a{" "}
          <a href="mailto:hola@loyvanta.com.mx" className={`rounded underline ${focusRing}`}>hola@loyvanta.com.mx</a>.
        </p>
      )}
      {current && <CurrentPlan role={role} base={base} subscription={current} refresh={refresh} available={available} disabled={paying} />}
      {pending && <PendingPayment role={role} base={base} subscription={pending} refresh={refresh} available={available} disabled={paying} />}

      <section aria-labelledby="planes" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="planes" className={sectionTitle}>{data.plans.length === 1 ? "Plan para tu plaza" : canSubscribe ? "Elige tu plan" : "Planes"}</h2>
          <div role="group" aria-label="Periodicidad de pago" className="flex gap-2">
            {(["MONTHLY", "ANNUAL"] as const).map((p) => (
              <button key={p} type="button" disabled={paying} aria-pressed={period === p} onClick={() => setPeriod(p)} className={filterButton(period === p)}>
                {p === "MONTHLY" ? "Mensual" : "Anual"}
              </button>
            ))}
          </div>
        </div>
        {available && current?.status === "ACTIVE" && data.plans.length > 1 && (
          <p className="max-w-2xl text-body-md text-lv-on-surface-variant">
            {current.cancelAtPeriodEnd
              ? "Podrás contratar otro plan cuando termine el periodo pagado."
              : "Para cambiar de plan, cancela el actual y contrata el otro cuando termine el periodo pagado."}
          </p>
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          {data.plans.map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              period={period}
              isCurrent={current?.plan === p.id && current.period === period}
              selectable={canSubscribe && data.plans.length > 1}
              selected={plan === p.id}
              disabled={paying}
              onSelect={() => setPlan(p.id)}
            />
          ))}
        </div>
      </section>

      {canSubscribe && data.terms && <Payment terms={data.terms} role={role} base={base} plan={chosen} period={period} email={data.payerEmail} replaces={subscription?.status} sending={paying} setSending={setPaying} refresh={refresh} />}
      {/* Sin cobros no hay nada que facturar ni se piden datos fiscales. */}
      {(available || subscription) && <EliteInvoicing role={role} base={base} />}
    </>
  );
}

function PlanCard({ plan, period, isCurrent, selectable, selected, disabled, onSelect }: {
  plan: PlanPrice;
  period: Period;
  isCurrent: boolean;
  selectable: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const info = PLANS.find((p) => p.id === plan.id);
  const price = period === "ANNUAL" ? plan.annual : plan.monthly;
  return (
    <article className={`flex flex-col gap-4 p-6 ${card} ${selectable && selected ? "border-lv-primary ring-1 ring-lv-primary" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-display text-headline-sm text-lv-on-surface">{plan.name}</h3>
        {isCurrent && <span className={greenPill}>Tu plan actual</span>}
      </div>
      {info && <p className="text-body-md text-lv-on-surface-variant">{info.description}</p>}
      <div>
        <p className="font-display text-headline-lg-mobile tabular-nums text-lv-on-surface">{pesos(price.base)} {perPeriod(period)} + IVA</p>
        <p className="mt-1 text-body-md tabular-nums text-lv-on-surface-variant">Total: {pesos(price.total)} {perPeriod(period)}, IVA incluido</p>
      </div>
      <ul className="flex flex-1 flex-col gap-2 border-t border-lv-outline-variant pt-4">
        {info?.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2 text-body-md text-lv-on-surface">
            <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-lv-primary" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
      {selectable && (
        <button type="button" disabled={disabled} aria-pressed={selected} onClick={onSelect} className={selected ? primaryButton : outlineButton}>
          {selected ? `${plan.name} elegido` : `Elegir ${plan.name}`}
        </button>
      )}
    </article>
  );
}

function Payment({ terms, role, base, plan, period, email: account, replaces, sending, setSending, refresh }: Shared & {
  plan: PlanPrice;
  period: Period;
  email: string;
  terms: { version: string; url: string };
  /** Estado de la contratación anterior, que se cierra al abrir otra. */
  replaces?: Subscription["status"];
  sending: boolean;
  setSending: (sending: boolean) => void;
}) {
  const [email, setEmail] = useState(account);
  const [error, setError] = useState<string | null>(null);
  const total = (period === "ANNUAL" ? plan.annual : plan.monthly).total;
  // La autorización vale para el plan y el periodo que se mostraban: al cambiarlos se pide otra vez.
  const choice = `${plan.id}-${period}`;
  const [authorized, setAuthorized] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const { url } = await apiFetch<{ url: string }>(`${base}/checkout`, tokenKey(role), {
        method: "POST",
        body: JSON.stringify({ plan: plan.id, period, payerEmail: email, acceptedTerms: terms.version }),
        signal: AbortSignal.timeout(45000),
      });
      window.location.assign(url);
    } catch (err) {
      setError(errorText(err));
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className={`flex flex-col gap-4 p-6 ${card}`}>
      <h2 className={sectionTitle}>Pago con Mercado Pago</h2>
      <TextField label="Correo de tu cuenta de Mercado Pago" type="email" autoComplete="email" required maxLength={254} value={email} onChange={setEmail} className="max-w-md" />
      <p className="max-w-2xl text-body-md text-lv-on-surface-variant">
        Usa el mismo correo con el que pagarás: si es otro, Mercado Pago rechaza el pago. Puedes pagar con tarjeta o con tu saldo.
      </p>
      <p className="max-w-2xl text-body-md text-lv-on-surface-variant">
        El primer cobro es hoy y se repite el mismo día de cada {period === "ANNUAL" ? "año" : "mes"}. Puedes cancelar aquí cuando quieras, sin penalización: no habrá más cobros y conservas el plan hasta el fin del periodo pagado. Al menos cinco días naturales antes de cada renovación te avisaremos al correo con el que entras a Loyvanta.
        {replaces === "PAST_DUE" && " Al continuar se cancela tu suscripción con pago atrasado."}
        {replaces === "PENDING" && " Al continuar se cierra el pago que dejaste sin terminar."}
      </p>
      <label className="flex max-w-2xl items-start gap-3 text-body-md text-lv-on-surface">
        <input
          type="checkbox"
          required
          disabled={sending}
          checked={authorized === choice}
          onChange={(event) => setAuthorized(event.target.checked ? choice : null)}
          className={`mt-0.5 h-6 w-6 shrink-0 accent-lv-primary ${focusRing}`}
        />
        <span>
          Autorizo a Loyvanta a cobrar {pesos(total)} {perPeriod(period)}, IVA incluido, con renovación automática hasta que yo cancele. Leí y acepto las{" "}
          <a href={terms.url} target="_blank" rel="noopener" className={`rounded underline ${focusRing}`}>condiciones de contratación</a>.
        </span>
      </label>
      {error && <p role="alert" className="text-body-md text-lv-error">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={sending} className={primaryButton}>
          {sending ? "Abriendo Mercado Pago…" : `Contratar ${plan.name}`}
        </button>
        {error && <button type="button" onClick={() => refresh()} className={outlineButton}>Actualizar estado</button>}
      </div>
    </form>
  );
}

type PlanCardProps = Shared & { subscription: Subscription; available: boolean; disabled: boolean };

function PendingPayment({ role, base, subscription, refresh, available, disabled }: PlanCardProps) {
  return (
    <section aria-labelledby="pago-pendiente" className={`flex flex-col items-start justify-between gap-4 p-6 md:flex-row md:items-center ${card}`}>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="pago-pendiente" className={sectionTitle}>{subscription.planName}</h2>
          <span className={amberPill}>Pago sin confirmar</span>
        </div>
        <p className="max-w-2xl text-body-md text-lv-on-surface-variant">
          Tu plan se activa cuando Mercado Pago confirma el pago. Si ya pagaste, actualiza el estado en un momento.
          {!subscription.checkoutUrl && (available
            ? " El enlace de pago ya venció: si no pagaste, contrata de nuevo aquí abajo."
            : " La contratación en línea no está disponible por ahora.")}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-3">
        {subscription.checkoutUrl && !disabled && <a href={subscription.checkoutUrl} className={primaryButton}>Continuar pago</a>}
        <button type="button" disabled={disabled} onClick={() => refresh()} className={outlineButton}>Actualizar estado</button>
        <CancelPlan role={role} base={base} subscription={subscription} refresh={refresh} available={available} disabled={disabled} />
      </div>
    </section>
  );
}

function CurrentPlan({ role, base, subscription, refresh, available, disabled }: PlanCardProps) {
  const { currentPeriodEnd: end, cancelAtPeriodEnd, status, total, period, planName } = subscription;
  const pill = status === "PAST_DUE" ? errorPill : cancelAtPeriodEnd ? outlinePill : greenPill;
  const label = status === "PAST_DUE" ? "Pago atrasado" : cancelAtPeriodEnd ? "Cancelada" : "Activa";
  const price = `${pesos(total)} ${perPeriod(period)}, IVA incluido`;
  const detail = status === "PAST_DUE"
    ? `Mercado Pago no ha podido cobrar la renovación. Revisa tu forma de pago en Mercado Pago${available ? " o contrata de nuevo" : ""}.`
    : cancelAtPeriodEnd
      ? `No se harán más cobros.${end ? ` Conservas el plan hasta el ${longDate(end)}.` : ""}`
      : `${!end ? "" : isFuture(end) ? `Se renueva el ${longDate(end)} · ` : "Esperamos la confirmación de tu renovación · "}${price}`;
  return (
    <section aria-labelledby="suscripcion" className={`flex flex-col items-start justify-between gap-4 p-6 md:flex-row md:items-center ${card}`}>
      <div className="flex flex-col gap-1">
        <p className="text-label-lg text-lv-on-surface-variant">Tu suscripción</p>
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="suscripcion" className={sectionTitle}>{planName}</h2>
          <span className={pill}>{label}</span>
        </div>
        <p className="max-w-2xl text-body-md text-lv-on-surface-variant">{detail}</p>
      </div>
      {!cancelAtPeriodEnd && <CancelPlan role={role} base={base} subscription={subscription} refresh={refresh} available={available} disabled={disabled} />}
    </section>
  );
}

function CancelPlan({ role, base, subscription, refresh, available, disabled }: PlanCardProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = subscription.status === "PENDING";
  const end = subscription.status === "ACTIVE" && isFuture(subscription.currentPeriodEnd) ? subscription.currentPeriodEnd : null;

  function close() {
    if (sending) return;
    dialog.current?.close();
    // Una respuesta perdida también puede implicar una cancelación aplicada.
    if (error) refresh();
  }

  async function confirm() {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const { subscription: now } = await apiFetch<{ subscription: Subscription | null }>(`${base}/cancel`, tokenKey(role), { method: "POST", signal: AbortSignal.timeout(45000) });
      dialog.current?.close();
      refresh(pending && now?.status === "ACTIVE"
        ? "Tu pago ya estaba confirmado. Cancelamos la renovación y conservas el plan hasta el fin del periodo pagado."
        : pending ? "Cancelaste el pago." : "Cancelaste tu suscripción. No se harán más cobros.");
    } catch (err) {
      setError(errorText(err));
      setSending(false);
    }
  }

  return (
    <>
      <button type="button" disabled={disabled} onClick={() => dialog.current?.showModal()} className={`shrink-0 ${outlineButton}`}>
        {pending ? "Cancelar pago" : "Cancelar suscripción"}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(event) => { event.preventDefault(); close(); }}
        className={`m-auto w-[calc(100%-2rem)] max-w-md rounded-lv-xl bg-lv-surface-container-lowest p-6 text-left text-lv-on-surface shadow-xl backdrop:bg-lv-primary-dark/60 ${focusRing}`}
      >
        <h2 id={titleId} className="font-display text-headline-md">{pending ? "¿Cancelar este pago?" : `¿Cancelar ${subscription.planName}?`}</h2>
        <p className="mt-3 text-body-lg">
          {pending
            ? `El enlace de pago dejará de funcionar.${available ? " Podrás contratar cuando quieras." : ""}`
            : `Mercado Pago dejará de cobrarte.${end ? ` Conservas el plan hasta el ${longDate(end)}.` : " Tu plan termina hoy, salvo que ya hayas pagado la renovación."} Esta cancelación no se puede deshacer.`}
        </p>
        {error && <p role="alert" className="mt-4 text-body-md text-lv-error">{error}</p>}
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" disabled={sending} onClick={close} className={outlineButton}>{error ? "Cerrar" : "Volver"}</button>
          <button type="button" disabled={sending} onClick={confirm} className={`flex-1 ${dangerButton}`}>
            {sending ? "Cancelando…" : pending ? "Cancelar pago" : "Cancelar suscripción"}
          </button>
        </div>
      </dialog>
    </>
  );
}
