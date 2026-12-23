"use client";

import Link from "next/link";
import { useState } from "react";
import { clearSession, useRoleSession } from "../lib/session";

export function Field({ id, label, value, onChange, type = "text", autoComplete, inputMode, required }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  inputMode?: "numeric" | "text";
  required?: boolean;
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
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm outline-none focus:border-mp-navy"
      />
    </div>
  );
}

/**
 * Contraseña temporal recién creada. La API no la guarda en claro ni la vuelve a mostrar.
 */
export function TemporaryPassword({ who, email, password, onClose }: {
  who: string;
  email: string;
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="rounded-xl border-2 border-mp-gold bg-mp-gold/10 p-5">
      <p className="text-sm font-bold text-mp-navy">Contraseña temporal de {who}</p>
      <p className="mt-1 text-xs text-mp-navy/70">
        Correo: <span className="font-semibold">{email}</span>
      </p>
      <p data-testid="temporary-password" className="mt-3 select-all break-all rounded-lg bg-white px-3 py-2 font-mono text-base font-bold text-mp-navy">
        {password}
      </p>
      <p className="mt-3 text-xs font-semibold text-mp-gold-dark">
        Cópiala ahora: no se volverá a mostrar. Entrégala por un medio seguro; al entrar por primera vez se le pedirá cambiarla.
      </p>
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true), () => {})}
          className="rounded-lg bg-mp-navy px-4 py-2 text-xs font-bold text-white"
        >
          {copied ? "Copiada" : "Copiar"}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-black/10 px-4 py-2 text-xs font-bold text-mp-navy">
          Ya la guardé
        </button>
      </div>
    </div>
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
