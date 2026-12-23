"use client";

import Link from "next/link";
import { useState } from "react";
import { clearSession, useRoleSession } from "../lib/session";

export function Field({ id, label, value, onChange, type = "text", autoComplete, inputMode, required, autoFocus, maxLength, errorId }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  inputMode?: "numeric" | "text";
  required?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  /** Id del mensaje de error (FormError) cuando se refiere a este campo: lo marca como inválido. */
  errorId?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-mp-navy/70">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        inputMode={inputMode}
        autoFocus={autoFocus}
        maxLength={maxLength}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
      />
    </div>
  );
}

/** Mensaje de error de un formulario del portal; los campos inválidos lo enlazan con aria-describedby. */
export function FormError({ id, message, className = "" }: { id: string; message: string | null; className?: string }) {
  if (!message) return null;
  return <p id={id} role="alert" className={`text-xs font-semibold text-red-600 ${className}`}>{message}</p>;
}

/**
 * Contraseña temporal recién creada o restablecida. La API no la guarda en claro ni la vuelve a
 * mostrar. La tarjeta no es una región viva: la vista anuncia aparte («Contraseña temporal de X
 * lista para entregar»), sin la contraseña, para que el lector de pantalla no la lea en voz
 * alta; se puede recorrer con el cursor o copiar con el botón.
 */
export function TemporaryPassword({ id, who, email, password, onClose }: {
  id: string;
  who: string;
  email: string;
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const titleId = `temporary-password-title-${id}`;
  return (
    <section aria-labelledby={titleId} data-testid="temporary-password-card" className="rounded-xl border-2 border-mp-gold bg-mp-gold/10 p-5">
      <p id={titleId} className="text-sm font-bold text-mp-navy">
        Contraseña temporal de {who} lista para entregar
      </p>
      <p className="mt-1 text-xs text-mp-navy/70">
        Correo: <span className="font-semibold">{email}</span>
      </p>
      <p className="mt-3 rounded-lg bg-white px-3 py-2">
        <span className="sr-only">Contraseña temporal: </span>
        <span data-testid="temporary-password" className="select-all break-all font-mono text-base font-bold text-mp-navy">
          {password}
        </span>
      </p>
      <p className="mt-3 text-xs font-semibold text-mp-navy">
        Cópiala ahora: no se volverá a mostrar. Entrégala por un medio seguro; al entrar se le pedirá cambiarla.
      </p>
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true), () => {})}
          className="rounded-lg bg-mp-navy px-4 py-2 text-xs font-bold text-white"
        >
          {copied ? "Copiada" : "Copiar"}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-black/10 bg-white px-4 py-2 text-xs font-bold text-mp-navy">
          Ya la entregué
        </button>
      </div>
    </section>
  );
}

/** Marco del portal de la plataforma; se desmonta si la sesión se cierra o vence. */
export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  const active = useRoleSession("superadmin");
  if (!active) return null;
  return (
    <div className="min-h-screen bg-mp-surface">
      <header className="flex items-center justify-between gap-4 border-b border-black/5 bg-white px-4 py-4 md:px-8">
        <Link href="/superadmin/plazas" className="text-sm font-black tracking-tight text-mp-navy">
          Loyvanta <span className="ml-2 text-xs font-bold tracking-wide text-mp-navy/70">PLATAFORMA</span>
        </Link>
        <button
          type="button"
          onClick={() => clearSession("superadmin")}
          className="rounded-lg border border-black/10 px-4 py-2 text-xs font-bold text-mp-navy hover:bg-black/5"
        >
          Cerrar sesión
        </button>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 md:px-8">{children}</main>
    </div>
  );
}

export const PLAZA_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Activa",
  DRAFT: "En preparación",
  SUSPENDED: "Suspendida",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = status === "ACTIVE" ? "bg-emerald-100 text-emerald-800" : status === "SUSPENDED" ? "bg-red-100 text-red-800" : "bg-mp-gold/20 text-mp-gold-dark";
  return <span className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold ${tone}`}>{PLAZA_STATUS_LABELS[status] ?? status}</span>;
}
