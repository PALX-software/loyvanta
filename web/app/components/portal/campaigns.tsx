"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CampaignStatus, PromotionStatus } from "../../lib/campaigns";
import { amberPill, card, dangerButton, greenPill, outlineButton, outlinePill } from "./styles";

const STATUS: Record<PromotionStatus | CampaignStatus, [label: string, className: string]> = {
  ACTIVE: ["Activa", greenPill],
  SCHEDULED: ["Programada", amberPill],
  PAUSED: ["Pausada", amberPill],
  SOLD_OUT: ["Agotada", amberPill],
  ENDED: ["Terminada", outlinePill],
  DRAFT: ["Borrador", outlinePill],
};

export function StatusPill({ status }: { status: PromotionStatus | CampaignStatus }) {
  const [label, className] = STATUS[status];
  return <span className={className}>{label}</span>;
}

export function Meter({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span aria-hidden className="block h-2 w-full overflow-hidden rounded-lv-full bg-lv-surface-container-highest">
      <span className="block h-full rounded-lv-full bg-lv-primary" style={{ width: `${width}%` }} />
    </span>
  );
}

/** Cifra con su explicación y, con `of`, la barra de cuánto representa. */
export function Stat({ label, value, detail, share, of }: { label: string; value: string; detail: string; share?: number; of?: number | null }) {
  return (
    <div className={`flex flex-col gap-2 p-5 ${card}`}>
      <p className="text-body-md text-lv-on-surface-variant">{label}</p>
      <p className="font-display text-headline-lg-mobile tabular-nums text-lv-on-surface">{value}</p>
      {share !== undefined && !!of && <Meter value={share} max={of} />}
      <p className="text-body-md text-lv-on-surface-variant">{detail}</p>
    </div>
  );
}

/** Opción de un grupo de botones de radio, con su borde como selección. */
export function Choice({ name, checked, onChange, disabled, label, detail, extra }: {
  name: string; checked: boolean; onChange: () => void; disabled?: boolean; label: string; detail?: string; extra?: React.ReactNode;
}) {
  return (
    <label className={`flex min-h-14 items-center gap-3 rounded-lv-md border p-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-lv-primary ${
      checked ? "border-lv-primary bg-lv-surface-container-low ring-1 ring-lv-primary" : "border-lv-outline-variant bg-lv-surface-container-lowest"
    } ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} disabled={disabled} className="h-5 w-5 shrink-0 accent-lv-primary outline-none" />
      <span className="min-w-0 flex-1">
        <span className="block text-title-sm text-lv-on-surface wrap-anywhere">{label}</span>
        {detail && <span className="block text-body-md text-lv-on-surface-variant wrap-anywhere">{detail}</span>}
      </span>
      {extra && <span className="shrink-0">{extra}</span>}
    </label>
  );
}

/** Filas de «dato: valor». */
export function DataList({ rows }: { rows: [label: string, value: string][] }) {
  return (
    <dl className="divide-y divide-lv-outline-variant">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
          <dt className="text-body-md text-lv-on-surface-variant">{label}</dt>
          <dd className="text-label-lg text-lv-on-surface wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Resultado de la última acción; recibe el foco. Vacío no ocupa lugar en la página. */
export function Notice({ ref, error, done }: { ref: React.Ref<HTMLDivElement>; error: string | null; done: string | null }) {
  return (
    <div ref={ref} tabIndex={-1} className={`text-body-md outline-none ${error || done ? "" : "-mb-8"}`}>
      {error && <p role="alert" className="text-lv-error">{error}</p>}
      <p role="status" className="text-lv-primary empty:hidden">{done}</p>
    </div>
  );
}

/** Elimina un borrador después de confirmarlo ahí mismo. */
export function DeleteDraft({ disabled, deleting, onDelete }: { disabled: boolean; deleting: boolean; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!confirming) return <button ref={button} type="button" disabled={disabled} onClick={() => setConfirming(true)} className={dangerButton}>Eliminar borrador</button>;
  return (
    <div role="group" aria-label="Eliminar borrador" className="flex flex-col gap-3">
      <p className="text-body-md text-lv-on-surface">¿Eliminar este borrador? No se puede recuperar.</p>
      <button type="button" autoFocus disabled={disabled} onClick={onDelete} className={dangerButton}>{deleting ? "Eliminando…" : "Sí, eliminar"}</button>
      <button type="button" disabled={disabled} onClick={() => { flushSync(() => setConfirming(false)); button.current?.focus(); }} className={outlineButton}>Conservar</button>
    </div>
  );
}
