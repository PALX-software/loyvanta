"use client";

import { useId, useRef, useState } from "react";
import { ApiError, apiFetch } from "../../lib/api";
import { LoadingState, useApiResource } from "../../lib/resource";
import { tokenKey } from "../../lib/session";
import { amberPill, card, field, fieldLabel, greenPill, outlineButton, outlinePill, primaryButton, sectionTitle } from "./styles";
import TextField from "./TextField";

/* ---------- API: /retailer/elite/billing y /admin/elite/billing ---------- */

interface TaxProfile {
  taxId: string;
  legalName: string;
  taxRegime: string;
  postalCode: string;
  cfdiUse: string;
  email: string;
}

interface Payment {
  id: string;
  planName: string;
  paidAt: string;
  status: "APPROVED" | "REFUNDED" | "CHARGED_BACK";
  base: number;
  iva: number;
  total: number;
  invoiceUuid: string | null;
}

interface Invoicing {
  profile: TaxProfile | null;
  payments: Payment[];
  options: {
    regimes: { id: string; name: string; fisica: boolean; moral: boolean; expenses: boolean }[];
    uses: { id: string; name: string }[];
  };
}

const EMPTY: TaxProfile = { taxId: "", legalName: "", taxRegime: "", postalCode: "", cfdiUse: "G03", email: "" };
const pesos = (value: number) => `$${value.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });

type Props = { role: "retailer" | "admin"; base: string };

/** Datos fiscales de quien paga y sus cobros con el estado de cada factura. */
export default function EliteInvoicing({ role, base }: Props) {
  const resource = useApiResource<Invoicing>(role, `${base}/billing`);
  const [saved, setSaved] = useState<Invoicing | null>(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const data = saved ?? resource.data;
  const heading = useRef<HTMLHeadingElement>(null);

  // El botón que se pulsó desaparece: el foco pasa al encabezado.
  function show(form: boolean, message = "") {
    setEditing(form);
    setNotice(message);
    heading.current?.focus();
  }

  return (
    <section aria-labelledby="facturacion" className={`flex flex-col gap-6 p-6 ${card}`}>
      <div>
        <h2 ref={heading} id="facturacion" tabIndex={-1} className={`outline-none ${sectionTitle}`}>Facturación</h2>
        <p className="mt-1 max-w-2xl text-body-md text-lv-on-surface-variant">
          Con estos datos preparamos la factura de cada cobro y la enviamos al correo que indiques.
        </p>
      </div>
      <p role="status" className={notice ? "text-body-md text-lv-primary" : "sr-only"}>{notice}</p>
      {!data && <LoadingState resource={resource} label="tu facturación" />}
      {data && (editing || !data.profile ? (
        <TaxForm
          role={role}
          base={base}
          options={data.options}
          profile={data.profile}
          onCancel={data.profile ? () => show(false) : undefined}
          onSaved={(next) => {
            setSaved(next);
            show(false, "Guardamos tus datos fiscales.");
          }}
        />
      ) : (
        <TaxSummary profile={data.profile} options={data.options} onEdit={() => show(true)} />
      ))}
      {data && data.payments.length > 0 && <Payments payments={data.payments} />}
    </section>
  );
}

function TaxSummary({ profile, options, onEdit }: { profile: TaxProfile; options: Invoicing["options"]; onEdit: () => void }) {
  const rows = [
    ["RFC", profile.taxId],
    ["Nombre o razón social", profile.legalName],
    ["Régimen fiscal", `${profile.taxRegime} · ${options.regimes.find((r) => r.id === profile.taxRegime)?.name ?? ""}`],
    ["Código postal fiscal", profile.postalCode],
    ["Uso de la factura", options.uses.find((u) => u.id === profile.cfdiUse)?.name ?? profile.cfdiUse],
    ["Correo para recibirla", profile.email],
  ];
  return (
    <div className="flex flex-col items-start gap-4">
      <dl className="grid w-full gap-4 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-body-sm text-lv-on-surface-variant">{label}</dt>
            <dd className="text-body-md text-lv-on-surface wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={onEdit} className={outlineButton}>Cambiar datos fiscales</button>
    </div>
  );
}

function TaxForm({ role, base, options, profile, onCancel, onSaved }: Props & {
  options: Invoicing["options"];
  profile: TaxProfile | null;
  onCancel?: () => void;
  onSaved: (next: Invoicing) => void;
}) {
  const [form, setForm] = useState(profile ?? EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const set = (key: keyof TaxProfile) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  // El RFC de una persona moral tiene 12 caracteres; el de una persona física, 13.
  const rfc = form.taxId.trim();
  const regimes = options.regimes.filter((r) => (rfc.length === 12 ? r.moral : rfc.length === 13 ? r.fisica : true));
  const regime = regimes.find((r) => r.id === form.taxRegime);
  const uses = options.uses.filter((u) => u.id !== "G03" || !regime || regime.expenses);
  const taxRegime = regime?.id ?? "";
  const cfdiUse = uses.some((u) => u.id === form.cfdiUse) ? form.cfdiUse : uses[0].id;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(await apiFetch<Invoicing>(`${base}/billing/profile`, tokenKey(role), {
        method: "PUT",
        body: JSON.stringify({ ...form, taxRegime, cfdiUse }),
        signal: AbortSignal.timeout(20000),
      }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No pudimos confirmar si se guardaron tus datos. Intenta de nuevo.");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <p className="text-body-md text-lv-on-surface-variant sm:col-span-2">Escríbelos como aparecen en tu Constancia de Situación Fiscal.</p>
      <TextField label="RFC" required minLength={12} maxLength={13} autoComplete="off" value={form.taxId} onChange={(v) => set("taxId")(v.toUpperCase())} />
      <TextField label="Nombre o razón social" required minLength={2} maxLength={254} autoComplete="organization" value={form.legalName} onChange={set("legalName")} />
      <div>
        <label htmlFor={`${id}-regimen`} className={fieldLabel}>Régimen fiscal<span aria-hidden> *</span></label>
        <select id={`${id}-regimen`} required value={taxRegime} onChange={(e) => set("taxRegime")(e.target.value)} className={field}>
          <option value="" disabled>Elige tu régimen</option>
          {regimes.map((r) => <option key={r.id} value={r.id}>{r.id} · {r.name}</option>)}
        </select>
      </div>
      <TextField label="Código postal de tu domicilio fiscal" required inputMode="numeric" pattern="[0-9]{5}" title="5 dígitos" maxLength={5} autoComplete="postal-code" value={form.postalCode} onChange={(v) => set("postalCode")(v.replace(/\D/g, ""))} />
      <div>
        <label htmlFor={`${id}-uso`} className={fieldLabel}>Uso de la factura<span aria-hidden> *</span></label>
        <select id={`${id}-uso`} required value={cfdiUse} onChange={(e) => set("cfdiUse")(e.target.value)} className={field}>
          {uses.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </div>
      <TextField label="Correo para recibir la factura" type="email" required maxLength={254} autoComplete="email" value={form.email} onChange={set("email")} />
      {error && <p role="alert" className="text-body-md text-lv-error sm:col-span-2">{error}</p>}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Guardando…" : "Guardar datos fiscales"}</button>
        {onCancel && <button type="button" disabled={saving} onClick={onCancel} className={outlineButton}>Volver</button>}
      </div>
    </form>
  );
}

function Payments({ payments }: { payments: Payment[] }) {
  return (
    <div className="border-t border-lv-outline-variant pt-6">
      <h3 className="font-display text-headline-sm text-lv-on-surface">Tus pagos</h3>
      <ul className="mt-2 divide-y divide-lv-outline-variant">
        {payments.map((p) => (
          <li key={p.id} className="flex flex-col items-start justify-between gap-2 py-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-title-sm text-lv-on-surface">{p.planName} · {pesos(p.total)} MXN</p>
              <p className="text-body-md text-lv-on-surface-variant">{date(p.paidAt)} · {pesos(p.base)} + {pesos(p.iva)} de IVA</p>
              {p.invoiceUuid && <p className="text-body-sm text-lv-on-surface-variant wrap-anywhere">Folio fiscal: {p.invoiceUuid}</p>}
            </div>
            {p.status !== "APPROVED"
              ? <span className={outlinePill}>{p.status === "REFUNDED" ? "Devuelto" : "En disputa con el banco"}</span>
              : p.invoiceUuid ? <span className={greenPill}>Facturado</span> : <span className={amberPill}>Factura pendiente</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
