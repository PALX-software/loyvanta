"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LEAD_INTENT_EVENT, LEAD_PLANS, LEAD_ROLES, isValidPhone, type LeadIntent, type LeadPlan, type LeadRole } from "./leadIntent";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const MESSAGE_MAX = 1000;

type Fields = {
  name: string;
  company: string;
  city: string;
  storeCount: string;
  email: string;
  phone: string;
  role: LeadRole | "";
  plan: LeadPlan | "";
  message: string;
  privacyAccepted: boolean;
  /** Campo trampa; su nombre (HONEYPOT) no significa nada para el autocompletado. */
  trap: string;
};
type FieldName = Exclude<keyof Fields, "trap">;
type Status = { kind: "idle" | "sending" | "sent" | "error"; text: string };

const EMPTY: Fields = {
  name: "",
  company: "",
  city: "",
  storeCount: "",
  email: "",
  phone: "",
  role: "",
  plan: "",
  message: "",
  privacyAccepted: false,
  trap: "",
};

/** Debe coincidir con HONEYPOT_FIELD de server/src/routes/publicLeads.ts. */
const HONEYPOT = "f7c2";

// Orden en que se enfoca el primer campo con error.
const ORDER: FieldName[] = ["name", "company", "city", "storeCount", "email", "phone", "role", "plan", "message", "privacyAccepted"];

function validate(f: Fields): Partial<Record<FieldName, string>> {
  const errors: Partial<Record<FieldName, string>> = {};
  if (!f.name.trim()) errors.name = "Escribe tu nombre.";
  if (!f.company.trim()) errors.company = "Escribe el nombre de tu plaza, local o empresa.";
  if (!f.city.trim()) errors.city = "Escribe la ciudad.";
  if (f.storeCount.trim()) {
    const n = Number(f.storeCount);
    if (!Number.isInteger(n) || n < 1 || n > 10000) errors.storeCount = "Escribe un número entero entre 1 y 10,000.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errors.email = "Escribe un correo válido, por ejemplo nombre@empresa.mx.";
  if (f.phone.trim() && !isValidPhone(f.phone)) errors.phone = "Escribe un número de WhatsApp de al menos 7 dígitos o deja el campo vacío.";
  if (!f.role) errors.role = "Elige la opción que mejor te describe.";
  if (f.message.length > MESSAGE_MAX) errors.message = `El mensaje puede tener hasta ${MESSAGE_MAX.toLocaleString("es-MX")} caracteres.`;
  if (!f.privacyAccepted) errors.privacyAccepted = "Para enviar tu solicitud, acepta el Aviso de privacidad.";
  return errors;
}

// Borde lv-outline (contraste ≥ 3:1 sobre blanco) y anillo de foco visible con separación.
const field =
  "w-full rounded-lv-md border bg-lv-surface-container-lowest px-3 py-2.5 text-body-md text-lv-on-surface placeholder:text-lv-on-surface-variant focus:outline-none focus-visible:ring-2 focus-visible:ring-lv-primary focus-visible:ring-offset-2 focus-visible:ring-offset-lv-surface-container-lowest";
const label = "text-label-lg text-lv-on-surface";

export default function ContactForm() {
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "" });
  const formRef = useRef<HTMLFormElement>(null);

  // Los botones de la landing preseleccionan rol o plan (ver leadIntent.ts).
  useEffect(() => {
    const onIntent = (event: Event) => {
      const { role, plan } = (event as CustomEvent<LeadIntent>).detail ?? {};
      setFields((current) => ({
        ...current,
        ...(role ? { role } : {}),
        ...(plan ? { plan, role: role ?? (plan === "PLAZA" ? "PLAZA_ADMIN" : "RETAILER") } : {}),
      }));
      setStatus((current) => (current.kind === "sent" ? { kind: "idle", text: "" } : current));
      window.setTimeout(() => document.getElementById("lead-name")?.focus({ preventScroll: true }), 0);
    };
    window.addEventListener(LEAD_INTENT_EVENT, onIntent);
    return () => window.removeEventListener(LEAD_INTENT_EVENT, onIntent);
  }, []);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setFields((current) => ({ ...current, [key]: value }));
    if (key !== "trap" && errors[key as FieldName]) {
      setErrors((current) => ({ ...current, [key]: undefined }));
    }
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status.kind === "sending") return;
    const found = validate(fields);
    setErrors(found);
    const first = ORDER.find((name) => found[name]);
    if (first) {
      setStatus({ kind: "error", text: "Revisa los campos marcados." });
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }

    setStatus({ kind: "sending", text: "Enviando tu solicitud…" });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`${API_URL}/public/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          name: fields.name.trim(),
          company: fields.company.trim(),
          city: fields.city.trim(),
          storeCount: fields.storeCount.trim() ? Number(fields.storeCount) : null,
          email: fields.email.trim(),
          phone: fields.phone.trim(),
          role: fields.role,
          plan: fields.plan,
          message: fields.message.trim(),
          privacyAccepted: fields.privacyAccepted,
          [HONEYPOT]: fields.trap,
        }),
      });
      if (res.status === 201) {
        setFields(EMPTY);
        setStatus({ kind: "sent", text: "Recibimos tu solicitud. Te contactaremos por correo." });
      } else if (res.status === 400) {
        setStatus({ kind: "error", text: "Revisa los datos del formulario e inténtalo de nuevo." });
      } else if (res.status === 429) {
        setStatus({ kind: "error", text: "Recibimos varias solicitudes desde tu conexión. Intenta más tarde." });
      } else {
        setStatus({ kind: "error", text: "No pudimos enviar tu solicitud. Intenta más tarde." });
      }
    } catch {
      setStatus({ kind: "error", text: "No pudimos enviar tu solicitud. Intenta más tarde." });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  const sending = status.kind === "sending";
  const describe = (name: FieldName, hint?: string) => {
    const ids = [hint, errors[name] ? `lead-${name}-error` : undefined].filter(Boolean).join(" ");
    return ids || undefined;
  };
  const border = (name: FieldName) => (errors[name] ? "border-lv-error" : "border-lv-outline");
  const errorText = (name: FieldName) =>
    errors[name] ? (
      <p id={`lead-${name}-error`} className="text-body-sm text-lv-error">
        {errors[name]}
      </p>
    ) : null;

  const text = (name: "name" | "company" | "city" | "email" | "phone", labelText: string, props: Record<string, unknown> = {}, optional = false) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`lead-${name}`} className={label}>
        {labelText}
        {optional ? <span className="font-normal text-lv-on-surface-variant"> (opcional)</span> : null}
      </label>
      <input
        id={`lead-${name}`}
        name={name}
        value={fields[name]}
        onChange={(e) => set(name, e.target.value)}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={describe(name)}
        required={!optional}
        className={`${field} ${border(name)}`}
        {...props}
      />
      {errorText(name)}
    </div>
  );

  return (
    <section id="contacto" aria-labelledby="contacto-titulo" className="scroll-mt-16 border-t border-lv-outline-variant bg-lv-surface-container-low">
      <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-8 px-4 py-8 md:px-8 md:py-16 lg:grid-cols-12">
        <div className="flex flex-col gap-3 lg:col-span-4">
          <h2 id="contacto-titulo" className="text-balance font-display text-headline-lg-mobile text-lv-on-surface md:text-headline-lg">
            Solicita una demo
          </h2>
          <p className="text-pretty text-body-md text-lv-on-surface-variant">
            Cuéntanos sobre tu plaza o tu local. Te contactaremos por correo para resolver tus dudas y, si te interesa, preparar una cotización.
          </p>
          <p className="text-body-sm text-lv-on-surface-variant">Los campos marcados con * son obligatorios.</p>
        </div>

        <form
          ref={formRef}
          onSubmit={onSubmit}
          noValidate
          aria-describedby="lead-status"
          className="grid grid-cols-1 gap-4 rounded-lv-lg border border-lv-outline-variant bg-lv-surface-container-lowest p-4 md:grid-cols-2 md:p-6 lg:col-span-8"
        >
          {text("name", "Nombre *", { autoComplete: "name", maxLength: 120 })}
          {text("company", "Plaza, local o empresa *", { autoComplete: "organization", maxLength: 160 })}
          {text("city", "Ciudad *", { autoComplete: "address-level2", maxLength: 120 })}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="lead-storeCount" className={label}>
              Número de locales<span className="font-normal text-lv-on-surface-variant"> (opcional)</span>
            </label>
            <input
              id="lead-storeCount"
              name="storeCount"
              type="number"
              inputMode="numeric"
              min={1}
              max={10000}
              step={1}
              value={fields.storeCount}
              onChange={(e) => set("storeCount", e.target.value)}
              aria-invalid={errors.storeCount ? true : undefined}
              aria-describedby={describe("storeCount")}
              className={`${field} ${border("storeCount")}`}
            />
            {errorText("storeCount")}
          </div>

          {text("email", "Correo *", { type: "email", autoComplete: "email", maxLength: 254, inputMode: "email" })}
          {text("phone", "WhatsApp", { type: "tel", autoComplete: "tel", maxLength: 40, inputMode: "tel" }, true)}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="lead-role" className={label}>
              ¿Qué te describe mejor? *
            </label>
            <select
              id="lead-role"
              name="role"
              required
              value={fields.role}
              onChange={(e) => set("role", e.target.value as LeadRole | "")}
              aria-invalid={errors.role ? true : undefined}
              aria-describedby={describe("role")}
              className={`${field} ${border("role")}`}
            >
              <option value="">Elige una opción</option>
              {LEAD_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            {errorText("role")}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="lead-plan" className={label}>
              Plan de interés<span className="font-normal text-lv-on-surface-variant"> (opcional)</span>
            </label>
            <select
              id="lead-plan"
              name="plan"
              value={fields.plan}
              onChange={(e) => set("plan", e.target.value as LeadPlan | "")}
              className={`${field} border-lv-outline`}
            >
              <option value="">Aún no lo sé</option>
              {LEAD_PLANS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5 md:col-span-2">
            <label htmlFor="lead-message" className={label}>
              Mensaje<span className="font-normal text-lv-on-surface-variant"> (opcional)</span>
            </label>
            <textarea
              id="lead-message"
              name="message"
              rows={4}
              maxLength={MESSAGE_MAX}
              value={fields.message}
              onChange={(e) => set("message", e.target.value)}
              aria-invalid={errors.message ? true : undefined}
              aria-describedby={describe("message", "lead-message-count")}
              className={`${field} ${border("message")} resize-y`}
            />
            <p id="lead-message-count" className="text-body-sm text-lv-on-surface-variant">
              {fields.message.length.toLocaleString("es-MX")} de {MESSAGE_MAX.toLocaleString("es-MX")} caracteres
            </p>
            {errorText("message")}
          </div>

          {/* Campo trampa para bots: oculto para las personas y para lectores de pantalla. */}
          <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
            <label htmlFor={`lead-${HONEYPOT}`}>No llenes este campo</label>
            <input
              id={`lead-${HONEYPOT}`}
              name={HONEYPOT}
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={fields.trap}
              onChange={(e) => set("trap", e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5 md:col-span-2">
            <div className="flex items-start gap-3">
              <input
                id="lead-privacyAccepted"
                name="privacyAccepted"
                type="checkbox"
                required
                checked={fields.privacyAccepted}
                onChange={(e) => set("privacyAccepted", e.target.checked)}
                aria-invalid={errors.privacyAccepted ? true : undefined}
                aria-describedby={describe("privacyAccepted")}
                className="mt-0.5 h-5 w-5 shrink-0 accent-lv-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-primary focus-visible:ring-offset-2 focus-visible:ring-offset-lv-surface-container-lowest"
              />
              <label htmlFor="lead-privacyAccepted" className="text-body-md text-lv-on-surface">
                He leído y acepto el{" "}
                <Link
                  href="/aviso-de-privacidad"
                  target="_blank"
                  rel="noopener"
                  className="rounded-sm font-semibold text-lv-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-primary focus-visible:ring-offset-2"
                >
                  Aviso de privacidad<span className="sr-only"> (se abre en otra pestaña)</span>
                </Link>{" "}
                *
              </label>
            </div>
            {errorText("privacyAccepted")}
          </div>

          <div className="flex flex-col gap-3 md:col-span-2 md:flex-row md:items-center md:justify-between">
            <p
              id="lead-status"
              role="status"
              aria-live="polite"
              className={`text-body-md ${
                status.kind === "error" ? "text-lv-error" : status.kind === "sent" ? "text-lv-primary" : "text-lv-on-surface-variant"
              }`}
            >
              {status.text}
            </p>
            <button
              type="submit"
              disabled={sending}
              aria-disabled={sending}
              className="inline-flex shrink-0 items-center justify-center rounded-lv-md bg-lv-primary px-6 py-3 text-label-lg text-lv-on-primary transition-colors duration-150 ease-state-change hover:bg-lv-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lv-primary focus-visible:ring-offset-2 focus-visible:ring-offset-lv-surface-container-lowest disabled:cursor-wait disabled:opacity-70"
            >
              {sending ? "Enviando…" : "Enviar solicitud"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
