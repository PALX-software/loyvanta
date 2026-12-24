"use client";

import { useId, useRef, useState } from "react";
import { amberPill, card, errorPill, field, fieldLabel, filterButton, insetCard, outlineButton, pageTitle, primaryButton } from "../../components/portal/styles";
import { ApiError, apiFetch, SUPERADMIN_TOKEN_KEY } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";
import { count, Field, FormError } from "../ui";
import RenewalNotices from "./RenewalNotices";

type Filter = "pending" | "invoiced" | "refunded";

interface Payment {
  id: string;
  plaza: string;
  /** null: paga la plaza. */
  store: string | null;
  planName: string;
  period: "MONTHLY" | "ANNUAL";
  paidAt: string;
  status: "APPROVED" | "REFUNDED" | "CHARGED_BACK";
  base: number;
  iva: number;
  total: number;
  providerPaymentId: string;
  invoiceUuid: string | null;
  invoiceTaxId: string | null;
  replacedInvoiceUuids: string[];
  taxProfile: { taxId: string; legalName: string; taxRegime: string; postalCode: string; cfdiUse: string; email: string } | null;
}

interface PaymentsPage {
  page: number;
  pages: number;
  total: number;
  payments: Payment[];
}

const FILTERS: { id: Filter; label: string; empty: string }[] = [
  { id: "pending", label: "Por facturar", empty: "No hay cobros por facturar." },
  { id: "invoiced", label: "Facturados", empty: "Todavía no hay cobros facturados." },
  { id: "refunded", label: "Devueltos y contracargos", empty: "No hay cobros devueltos ni en disputa." },
];

const PUBLIC_RFC = "XAXX010101000";
const OTHER = "OTRO";
const PUBLIC_NAME = "Público en general (factura global)";

const pesos = (value: number) => `$${value.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" });

export default function SuperAdminBillingPage() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const resource = useApiResource<PaymentsPage>("superadmin", `/superadmin/billing/payments?filter=${filter}&page=${page}`);
  const { data } = resource;
  // Al facturar o comprobar puede haber menos páginas que antes.
  if (data && page > data.pages) setPage(data.pages);
  const title = useRef<HTMLHeadingElement>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  async function check() {
    if (checking) return;
    setChecking(true);
    setCheckError(null);
    setNotice("");
    try {
      const { failed, remaining } = await apiFetch<{ failed: number; remaining: number }>("/superadmin/billing/check", SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        signal: AbortSignal.timeout(120000),
      });
      if (failed) setCheckError(`No pudimos comprobar ${count(failed, "suscripción", "suscripciones")}. Intenta de nuevo antes de emitir facturas.`);
      else if (remaining) setCheckError(`${remaining === 1 ? "Falta" : "Faltan"} ${count(remaining, "suscripción", "suscripciones")} por comprobar. Vuelve a pulsar el botón.`);
      else setNotice("Los cobros están al día con Mercado Pago.");
      resource.reload();
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : "No pudimos comprobar los cobros. Intenta de nuevo antes de emitir facturas.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="max-w-2xl">
        <h1 ref={title} tabIndex={-1} className={`outline-none ${pageTitle}`}>Facturación</h1>
        <p className="mt-1 text-body-lg text-lv-on-surface-variant">
          Cobros de Loyvanta Elite a locatarios y plazas. Loyvanta no emite la factura: hazla en el portal del SAT o con tu contador y registra aquí su folio fiscal.
        </p>
      </div>
      <RenewalNotices />
      <div className="flex flex-col items-start gap-2">
        <button type="button" disabled={checking} onClick={check} className={outlineButton}>{checking ? "Comprobando…" : "Comprobar cobros en Mercado Pago"}</button>
        <p className="text-body-md text-lv-on-surface-variant">Hazlo antes de emitir facturas: encuentra devoluciones, contracargos y cobros que falten en la lista.</p>
        {checkError && <p role="alert" className="text-body-md text-lv-error">{checkError}</p>}
      </div>
      <div role="group" aria-label="Estado de la factura" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setPage(1); setNotice(""); setCheckError(null); }} className={filterButton(filter === f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <p role="status" className={notice ? "text-body-md text-lv-primary" : "sr-only"}>{notice}</p>

      {!data ? (
        <LoadingState resource={resource} label="los cobros" />
      ) : data.payments.length === 0 ? (
        <p className={`p-6 text-body-md text-lv-on-surface-variant ${card}`}>{FILTERS.find((f) => f.id === filter)?.empty}</p>
      ) : (
        <>
          <p className="text-body-md text-lv-on-surface-variant">{count(data.total, "cobro", "cobros")}</p>
          <ul className="flex flex-col gap-4">
            {data.payments.map((p) => (
              <PaymentCard
                key={`${p.id}-${p.invoiceUuid}`}
                payment={p}
                onRecorded={() => {
                  title.current?.focus();
                  setNotice(`Registramos la factura de ${p.store ?? p.plaza}.`);
                  resource.reload();
                }}
              />
            ))}
          </ul>
        </>
      )}
      {data && data.pages > 1 && (
        <nav aria-label="Páginas de cobros" className="flex items-center gap-4">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className={outlineButton}>Anterior</button>
          <p className="text-body-md text-lv-on-surface-variant">Página {page} de {data.pages}</p>
          <button type="button" disabled={page >= data.pages} onClick={() => setPage(page + 1)} className={outlineButton}>Siguiente</button>
        </nav>
      )}
    </div>
  );
}

function PaymentCard({ payment: p, onRecorded }: { payment: Payment; onRecorded: () => void }) {
  const [editing, setEditing] = useState(false);
  const tax = p.taxProfile;
  const refunded = p.status !== "APPROVED";
  const heading = useRef<HTMLHeadingElement>(null);
  // El botón que se pulsó desaparece: el foco pasa al encabezado del cobro.
  function edit(open: boolean) {
    setEditing(open);
    heading.current?.focus();
  }
  return (
    <li className={`flex flex-col gap-4 p-6 ${card}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="font-display text-headline-sm text-lv-on-surface outline-none wrap-anywhere">{p.store ?? p.plaza}</h2>
          <p className="text-body-md text-lv-on-surface-variant wrap-anywhere">
            {p.store && `${p.plaza} · `}{p.planName} {p.period === "ANNUAL" ? "anual" : "mensual"} · cobrado el {date(p.paidAt)}
          </p>
        </div>
        {p.status === "CHARGED_BACK" && <span className={errorPill}>En disputa</span>}
        {p.status === "REFUNDED" && <span className={errorPill}>Devuelto</span>}
        {p.status === "APPROVED" && !p.invoiceUuid && !tax && <span className={amberPill}>Sin datos fiscales</span>}
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <Item label="Subtotal" value={`${pesos(p.base)} MXN`} />
        <Item label="IVA (16 %)" value={`${pesos(p.iva)} MXN`} />
        <Item label="Total" value={`${pesos(p.total)} MXN`} />
        <Item label="Pago en Mercado Pago" value={p.providerPaymentId} />
      </dl>

      {tax && (
        <dl className={`grid gap-3 p-4 sm:grid-cols-2 ${insetCard}`}>
          <Item label="RFC" value={tax.taxId} />
          <Item label="Nombre o razón social" value={tax.legalName} />
          <Item label="Régimen fiscal" value={tax.taxRegime} />
          <Item label="Código postal fiscal" value={tax.postalCode} />
          <Item label="Uso de la factura" value={tax.cfdiUse} />
          <Item label="Enviar a" value={tax.email} />
        </dl>
      )}

      {p.invoiceUuid && (
        <p className="text-body-md text-lv-on-surface wrap-anywhere">
          Folio fiscal: {p.invoiceUuid} · a nombre de {p.invoiceTaxId === PUBLIC_RFC ? "público en general" : p.invoiceTaxId}
        </p>
      )}
      {p.replacedInvoiceUuids.length > 0 && (
        <p className="text-body-sm text-lv-on-surface-variant wrap-anywhere">Folios anteriores: {p.replacedInvoiceUuids.join(", ")}</p>
      )}
      {refunded && !p.invoiceUuid && !editing && (
        <p className="text-body-md text-lv-on-surface-variant">No emitas factura por este cobro. Si ya la habías emitido, registra su folio para corregirla.</p>
      )}
      {refunded && p.invoiceUuid && (
        <p className="text-body-md text-lv-error">Este cobro ya tenía factura. Revisa con tu contador si toca cancelarla o emitir una nota de crédito.</p>
      )}
      {(editing || (!refunded && !p.invoiceUuid)) && (
        <InvoiceForm payment={p} onCancel={editing ? () => edit(false) : undefined} onRecorded={onRecorded} />
      )}
      {!editing && (refunded || p.invoiceUuid) && (
        <button type="button" onClick={() => edit(true)} className={`self-start ${outlineButton}`}>{p.invoiceUuid ? "Corregir folio" : "Registrar una factura ya emitida"}</button>
      )}
    </li>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-body-sm text-lv-on-surface-variant">{label}</dt>
      <dd className="text-body-md text-lv-on-surface wrap-anywhere">{value}</dd>
    </div>
  );
}

function InvoiceForm({ payment, onCancel, onRecorded }: { payment: Payment; onCancel?: () => void; onRecorded: () => void }) {
  const id = useId();
  const [uuid, setUuid] = useState("");
  const tax = payment.taxProfile;
  const names = new Map([[PUBLIC_RFC, PUBLIC_NAME]]);
  if (tax) names.set(tax.taxId, `${tax.taxId} · ${tax.legalName}`);
  // El RFC de una factura ya registrada puede no ser el que tiene hoy el cliente.
  if (payment.invoiceTaxId && !names.has(payment.invoiceTaxId)) names.set(payment.invoiceTaxId, `${payment.invoiceTaxId} (datos anteriores)`);
  const [taxId, setTaxId] = useState(payment.invoiceTaxId ?? tax?.taxId ?? PUBLIC_RFC);
  const [other, setOther] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/superadmin/billing/payments/${encodeURIComponent(payment.id)}/invoice`, SUPERADMIN_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ uuid, taxId: taxId === OTHER ? other : taxId, otherTaxId: taxId === OTHER, previousUuid: payment.invoiceUuid, refunded: payment.status !== "APPROVED" }),
        signal: AbortSignal.timeout(45000),
      });
      onRecorded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No pudimos confirmar si se registró. Actualiza la lista antes de volver a intentarlo.");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-lv-outline-variant pt-4">
      <Field id={`${id}-folio`} label="Folio fiscal (UUID)" value={uuid} onChange={setUuid} required mono maxLength={36} autoComplete="off" errorId={error ? `${id}-error` : undefined} />
      <div>
        <label htmlFor={`${id}-nombre`} className={fieldLabel}>Factura a nombre de</label>
        <select id={`${id}-nombre`} value={taxId} onChange={(e) => setTaxId(e.target.value)} className={field}>
          {[...names].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value={OTHER}>Otro RFC (el cliente lo cambió después de emitir la factura)</option>
        </select>
      </div>
      {taxId === OTHER && (
        <Field id={`${id}-rfc`} label="RFC que aparece en la factura" value={other} onChange={(v) => setOther(v.toUpperCase())} required mono maxLength={13} autoComplete="off" errorId={error ? `${id}-error` : undefined} />
      )}
      <FormError id={`${id}-error`} message={error} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Registrando…" : "Registrar factura"}</button>
        {onCancel && <button type="button" disabled={saving} onClick={onCancel} className={outlineButton}>Volver</button>}
      </div>
    </form>
  );
}
